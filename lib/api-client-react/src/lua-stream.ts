import { getStreamLuaMessageUrl } from "./generated/api";
import type { LuaChatInput, LuaChatResponse, LuaStreamEvent } from "./generated/api.schemas";
import { customFetchStream } from "./custom-fetch";

export type LuaStreamListener = (event: LuaStreamEvent) => void;
type FetchLike = typeof fetch;

function parseBlock(block: string): LuaStreamEvent | null {
  const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart()).join("\n");
  if (!data || data === "[DONE]") return null;
  return JSON.parse(data) as LuaStreamEvent;
}

export async function readLuaMessageStream(
  input: LuaChatInput,
  listener: LuaStreamListener,
  signal?: AbortSignal,
  fetchImpl?: FetchLike,
): Promise<LuaChatResponse> {
  const response = await customFetchStream(getStreamLuaMessageUrl(), {
    method: "POST",
    headers: { accept: "text/event-stream" },
    body: JSON.stringify(input),
    signal,
  }, fetchImpl ?? fetch);
  let result: LuaChatResponse | null = null;
  let accumulatedMessage = "";
  const consumeEvent = (event: LuaStreamEvent) => {
    listener(event);
    if (event.type === "error") throw new Error(event.message || "A Lua não conseguiu concluir agora.");
    if (event.type === "delta") accumulatedMessage += event.text ?? "";
    // The care check runs in parallel: "replace" swaps everything already shown for the care message.
    if (event.type === "replace") accumulatedMessage = event.text ?? "";
    if (event.type === "result") {
      result = {
        message: event.careUrgent ? (event.message || accumulatedMessage) : (accumulatedMessage || event.message || ""),
        proposal: event.proposal ?? null,
        careUrgent: event.careUrgent ?? false,
        action: event.action ?? null,
        actions: event.actions ?? (event.action ? [event.action] : []),
        documents: event.documents ?? [],
        plans: event.plans ?? [],
        choices: event.choices ?? [],
        sources: event.sources ?? [],
      };
    }
  };

  if (response.body?.getReader) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          const event = parseBlock(block);
          if (event) consumeEvent(event);
        }
        if (done) break;
      }
      if (buffer.trim()) {
        const event = parseBlock(buffer);
        if (event) consumeEvent(event);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    }
  } else {
    const text = await response.text();
    let buffer = "";
    for (const line of text.split(/\r?\n/)) {
      buffer += `${line}\n`;
      if (line === "") {
        const event = parseBlock(buffer);
        if (event) consumeEvent(event);
        buffer = "";
      }
    }
    if (buffer.trim()) {
      const event = parseBlock(buffer);
      if (event) consumeEvent(event);
    }
  }
  if (!result) throw new Error("A Lua encerrou a resposta sem resultado.");
  return result;
}
