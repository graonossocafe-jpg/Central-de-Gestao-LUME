import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";
import { db, lumeLuaMemories } from "@workspace/db";
import type { Context } from "../lib/lume-context";
import {
  clearLuaMemories,
  deleteLuaMemory,
  listLuaMemories,
  loadLuaMemories,
  saveLuaMemory,
} from "../lib/lume-lua-memory";
import { LUA_TOOL_REGISTRY, parseLuaToolArguments } from "../lib/lume-lua-tools";

const scope = `memoria-${randomUUID()}`;
const me: Context = {
  scope, userId: `user:${randomUUID()}`, name: "Vitor Luiz Evangelista", role: "participant",
  demo: false, participantId: null, assignedIds: [],
};
const someoneElse: Context = { ...me, userId: `user:${randomUUID()}`, name: "Outra Pessoa" };

after(async () => {
  await db.delete(lumeLuaMemories).where(eq(lumeLuaMemories.scope, scope));
});

test("o caderno da Lua guarda lembranças curtas, sem nome, contato ou saúde, e só para a própria conta", async () => {
  assert.equal(await saveLuaMemory(me, { kind: "fato", source: "chat", text: "Vitor rende melhor de manhã, antes das 9h." }), true);
  assert.equal(await saveLuaMemory(me, { kind: "fato", source: "voz", text: "A filha se chama Ana; contato dela 11 98888-7777." }), true);
  assert.equal(await saveLuaMemory(me, { kind: "fato", source: "chat", text: "Toma 30 mg de remédio de manhã." }), false, "saúde nunca entra");
  assert.equal(await saveLuaMemory(me, { kind: "resumo", source: "chat", text: "Teve uma crise ontem à noite." }), false, "crise fica com o protocolo de cuidado");
  assert.equal(await saveLuaMemory(me, { kind: "fato", source: "chat", text: "vitor rende melhor de manhã, antes das 9h." }), true, "repetição não duplica");
  await saveLuaMemory(someoneElse, { kind: "fato", source: "chat", text: "Gosta de correr." });

  const mine = await loadLuaMemories(me);
  assert.equal(mine.length, 2);
  assert.deepEqual(mine.map((item) => item.texto), [
    "A pessoa rende melhor de manhã, antes das 9h.",
    "A filha se chama Ana; contato dela.",
  ]);
  assert.ok(mine.every((item) => !/Vitor|9888/.test(item.texto)));
  assert.ok(!(await loadLuaMemories(me)).some((item) => item.texto.includes("correr")), "nunca lê o caderno de outra conta");

  const listed = await listLuaMemories(me);
  await assert.rejects(deleteLuaMemory(someoneElse, listed[0]!.id), /não está no seu caderno/);
  await deleteLuaMemory(me, listed[0]!.id);
  assert.equal((await listLuaMemories(me)).length, 1);
  await clearLuaMemories(me);
  assert.equal((await listLuaMemories(me)).length, 0);
  assert.equal((await listLuaMemories(someoneElse)).length, 1, "apagar tudo não toca o caderno de outra conta");
  assert.deepEqual(await loadLuaMemories({ ...me, demo: true }), []);
});

test("a ferramenta lembrar valida o texto e o tipo no servidor", () => {
  assert.ok(LUA_TOOL_REGISTRY.some(({ name }) => name === "lembrar"));
  assert.deepEqual(parseLuaToolArguments("lembrar", { texto: "Prefere tarefas curtas", tipo: "fato" }), { texto: "Prefere tarefas curtas", tipo: "fato" });
  assert.throws(() => parseLuaToolArguments("lembrar", { texto: "x", tipo: "fato" }));
  assert.throws(() => parseLuaToolArguments("lembrar", { texto: "Prefere tarefas curtas", tipo: "segredo" }));
  assert.throws(() => parseLuaToolArguments("lembrar", { texto: "Prefere tarefas curtas", tipo: "fato", dono: "outra" }));
});
