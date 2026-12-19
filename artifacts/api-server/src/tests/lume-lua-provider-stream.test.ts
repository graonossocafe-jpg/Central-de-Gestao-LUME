import assert from "node:assert/strict";
import { test } from "node:test";
import { callLuaResponsesAPIStream, LuaProviderError } from "../lib/lume-lua-provider";

const realFetch = globalThis.fetch;
const sse = (...events: Array<Record<string, unknown>>) =>
  events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");

test("Lua transmite texto, informa quando prepara ferramenta e entrega a resposta final", async () => {
  globalThis.fetch = (async (_input, init) => {
    assert.equal(JSON.parse(String(init?.body)).stream, true);
    return new Response(sse(
      { type: "response.output_item.added", item: { type: "function_call", name: "prepare_day_plan" } },
      { type: "response.output_text.delta", delta: "Vamos por partes." },
      { type: "response.completed", response: { id: "resp-test", output_text: "Vamos por partes." } },
    ), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  }) as typeof fetch;
  try {
    const text: string[] = [];
    const statuses: string[] = [];
    const result = await callLuaResponsesAPIStream("test-only", { model: "test" }, {
      onText: (chunk) => text.push(chunk),
      onStatus: (message) => statuses.push(message),
    });
    assert.equal(text.join(""), "Vamos por partes.");
    assert.match(statuses[0] ?? "", /organizando/i);
    assert.equal(result.id, "resp-test");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("erros HTTP e eventos de erro do provedor falham sem inventar uma resposta", async () => {
  globalThis.fetch = (async () => new Response("{}", { status: 503 })) as typeof fetch;
  try {
    await assert.rejects(
      () => callLuaResponsesAPIStream("test-only", {}, { onText: () => undefined, onStatus: () => undefined }),
      (error: unknown) => error instanceof LuaProviderError && error.kind === "response",
    );
    globalThis.fetch = (async () => new Response(sse({ type: "response.failed", response: { status: "failed" } }), {
      status: 200, headers: { "Content-Type": "text/event-stream" },
    })) as typeof fetch;
    await assert.rejects(
      () => callLuaResponsesAPIStream("test-only", {}, { onText: () => undefined, onStatus: () => undefined }),
      (error: unknown) => error instanceof LuaProviderError && error.kind === "response",
    );
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("cancelar a solicitação interrompe o fluxo do provedor", async () => {
  globalThis.fetch = ((_input, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
  })) as typeof fetch;
  const controller = new AbortController();
  try {
    const pending = callLuaResponsesAPIStream("test-only", {}, {
      onText: () => undefined, onStatus: () => undefined,
    }, controller.signal);
    controller.abort();
    await assert.rejects(pending, (error: unknown) => error instanceof LuaProviderError && error.kind === "connection");
  } finally {
    globalThis.fetch = realFetch;
  }
});
