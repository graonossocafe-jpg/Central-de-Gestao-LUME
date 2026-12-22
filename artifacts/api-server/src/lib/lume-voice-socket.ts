import { createHash, randomBytes } from "node:crypto";
import type { Server, IncomingMessage } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { LuaVoiceRuntime } from "./lume-voice-runtime";

type SocketTicket = { callId: string; scope: string; participantHash: string; expiresAt: number };

const KEEP_ALIVE_MS = 20_000;

function hashTicket(ticket: string) {
  return createHash("sha256").update(ticket).digest("hex");
}

function sameOrigin(request: IncomingMessage): boolean {
  const origin = request.headers.origin;
  if (!origin) return true;
  const forwardedHost = request.headers["x-forwarded-host"];
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost?.split(",")[0]) ?? request.headers.host;
  try { return Boolean(host && new URL(origin).host.toLowerCase() === host.toLowerCase()); }
  catch { return false; }
}

export class LuaVoiceSocketGateway {
  readonly runtime = new LuaVoiceRuntime();
  private readonly tickets = new Map<string, SocketTicket>();
  private attached = false;

  issueTicket(callId: string, scope: string, participantHash: string) {
    if (!this.runtime.isCallOwnedBy(callId, scope, participantHash)) return null;
    const ticket = randomBytes(32).toString("base64url");
    const expiresAt = Date.now() + 30_000;
    this.tickets.set(hashTicket(ticket), { callId, scope, participantHash, expiresAt });
    return { ticket, expiresAt: new Date(expiresAt) };
  }

  attach(server: Server) {
    if (this.attached) return;
    this.attached = true;
    const sockets = new WebSocketServer({
      noServer: true,
      maxPayload: 20_000,
      perMessageDeflate: false,
      handleProtocols(protocols) {
        return protocols.has("lume-voice") ? "lume-voice" : false;
      },
    });

    server.on("upgrade", (request, socket, head) => {
      let url: URL;
      try { url = new URL(request.url ?? "/", "http://localhost"); }
      catch { return; }
      const match = /^\/api\/lume\/lua\/voice\/calls\/([A-Za-z0-9_-]{8,120})\/stream$/.exec(url.pathname);
      if (!match) return;
      if (!sameOrigin(request)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      const callId = match[1];
      const protocols = String(request.headers["sec-websocket-protocol"] ?? "").split(",").map((value) => value.trim());
      const ticket = protocols.find((value) => value !== "lume-voice") ?? "";
      const ticketHash = hashTicket(ticket);
      const record = this.tickets.get(ticketHash);
      this.tickets.delete(ticketHash);
      if (!record || record.callId !== callId || record.expiresAt <= Date.now() ||
          !this.runtime.isCallOwnedBy(record.callId, record.scope, record.participantHash) ||
          !protocols.includes("lume-voice")) {
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      sockets.handleUpgrade(request, socket, head, (client) => {
        sockets.emit("connection", client, request);
        const attached = this.runtime.attachAudioClient(callId, client);
        if (!attached) {
          client.close(1008, "Voice session unavailable");
          return;
        }
        client.on("message", (message) => {
          this.runtime.handleAudioClientMessage(callId, message.toString());
        });
        // Nothing travels while the person thinks in silence; without this a proxy may take the call for dead.
        const keepAlive = setInterval(() => {
          if (client.readyState === WebSocket.OPEN) client.ping();
        }, KEEP_ALIVE_MS);
        client.once("close", (code) => {
          clearInterval(keepAlive);
          void this.runtime.end(callId, "error", `browser_closed_${code}`);
        });
      });
    });

    // Prune unused one-time tickets without logging their values.
    const cleanup = setInterval(() => {
      const now = Date.now();
      for (const [ticketHash, record] of this.tickets) {
        if (record.expiresAt <= now) this.tickets.delete(ticketHash);
      }
    }, 30_000);
    cleanup.unref();
  }
}

export const luaVoiceSocketGateway = new LuaVoiceSocketGateway();
export type LuaVoiceSocket = WebSocket;
