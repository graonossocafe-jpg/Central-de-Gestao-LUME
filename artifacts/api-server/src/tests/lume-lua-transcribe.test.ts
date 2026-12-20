import assert from "node:assert/strict";
import { test } from "node:test";
import { dictationExtension, LuaTranscribeError, transcribeLuaAudio } from "../lib/lume-lua-transcribe";

const audio = Buffer.alloc(4000, 1);

test("o ditado manda o áudio uma vez para a OpenAI e devolve o texto com pontuação", async () => {
  const sent: Array<{ model: string; language: string; hasFile: boolean; auth: string }> = [];
  const fakeFetch = (async (_url: string, init?: RequestInit) => {
    const form = init?.body as FormData;
    sent.push({
      model: String(form.get("model")),
      language: String(form.get("language")),
      hasFile: form.get("file") instanceof Blob,
      auth: String((init?.headers as Record<string, string>).Authorization),
    });
    return new Response(JSON.stringify({ text: "  Oi, Lua. Como está meu dia?  " }), { status: 200 });
  }) as unknown as typeof fetch;
  const text = await transcribeLuaAudio("sk-test", audio, "audio/webm;codecs=opus", fakeFetch);
  assert.equal(text, "Oi, Lua. Como está meu dia?");
  assert.deepEqual(sent, [{ model: "gpt-transcribe", language: "pt", hasFile: true, auth: "Bearer sk-test" }]);
});

test("se a chave ainda não tiver o modelo novo, usa o anterior; outros erros não repetem", async () => {
  const models: string[] = [];
  const fallbackFetch = (async (_url: string, init?: RequestInit) => {
    const model = String((init?.body as FormData).get("model"));
    models.push(model);
    if (model === "gpt-transcribe") return new Response(JSON.stringify({ error: { message: "The model `gpt-transcribe` does not exist" } }), { status: 404 });
    return new Response(JSON.stringify({ text: "Funcionou." }), { status: 200 });
  }) as unknown as typeof fetch;
  assert.equal(await transcribeLuaAudio("sk-test", audio, "audio/mp4", fallbackFetch), "Funcionou.");
  assert.deepEqual(models, ["gpt-transcribe", "gpt-4o-transcribe"]);

  let calls = 0;
  const quotaFetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { message: "insufficient_quota" } }), { status: 429 });
  }) as unknown as typeof fetch;
  await assert.rejects(transcribeLuaAudio("sk-test", audio, "audio/webm", quotaFetch), (error: unknown) =>
    error instanceof LuaTranscribeError && error.kind === "provider");
  assert.equal(calls, 1);
});

test("só formatos de áudio conhecidos e texto não vazio", async () => {
  assert.equal(dictationExtension("audio/webm;codecs=opus"), "webm");
  assert.equal(dictationExtension("audio/mp4"), "m4a");
  assert.equal(dictationExtension("video/webm"), null);
  assert.equal(dictationExtension("application/json"), null);
  const never = (async () => { throw new Error("não deveria chamar"); }) as unknown as typeof fetch;
  await assert.rejects(transcribeLuaAudio("sk-test", audio, "text/plain", never), (error: unknown) =>
    error instanceof LuaTranscribeError && error.kind === "format");
  const empty = (async () => new Response(JSON.stringify({ text: "   " }), { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(transcribeLuaAudio("sk-test", audio, "audio/webm", empty), (error: unknown) =>
    error instanceof LuaTranscribeError && error.kind === "empty");
});
