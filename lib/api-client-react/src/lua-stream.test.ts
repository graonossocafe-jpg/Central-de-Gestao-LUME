import assert from "node:assert/strict";
import { test } from "node:test";
import { readLuaMessageStream } from "./lua-stream";

function sse(events: unknown[]) {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  const fakeFetch = (async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  })) as typeof fetch;
  return fakeFetch;
}

const care = "Você não está só. O CVV atende pelo 188, 24 horas. Em uma emergência, ligue 192.";

test("troca de cuidado substitui o texto já exibido na resposta final", async () => {
  const seen: string[] = [];
  const result = await readLuaMessageStream({ message: "oi" }, (event) => { seen.push(event.type); }, undefined, sse([
    { type: "delta", text: "Claro, vamos organizar " },
    { type: "replace", text: care, careUrgent: true },
    { type: "result", message: care, careUrgent: true, proposal: null, action: null, actions: [] },
  ]));
  assert.deepEqual(seen, ["delta", "replace", "result"]);
  assert.equal(result.message, care);
  assert.equal(result.careUrgent, true);
});

test("resposta normal continua usando o texto transmitido", async () => {
  const result = await readLuaMessageStream({ message: "oi" }, () => undefined, undefined, sse([
    { type: "delta", text: "Tudo " },
    { type: "delta", text: "certo." },
    { type: "result", message: "", careUrgent: false, proposal: null, action: null, actions: [] },
  ]));
  assert.equal(result.message, "Tudo certo.");
  assert.equal(result.careUrgent, false);
});
