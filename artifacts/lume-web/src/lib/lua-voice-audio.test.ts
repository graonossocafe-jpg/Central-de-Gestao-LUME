import assert from "node:assert/strict";
import test from "node:test";
import { LuaVoiceQueue, VoiceEar } from "./lua-voice-audio.ts";

const FRAME = 85;
const run = (ear: VoiceEar, levels: number[], luaTalking = false) => levels.map((rms) => ear.hear(rms, FRAME, luaTalking));
const times = (count: number, rms: number) => Array.from({ length: count }, () => rms);

test("barulho curto não conta como fala; uma palavra curta conta", () => {
  assert.ok(run(new VoiceEar(), [...times(6, 0.004), 0.3, ...times(6, 0.004)]).every((state) => state === "quiet"), "um estalo forte");
  assert.ok(run(new VoiceEar(), [...times(6, 0.004), 0.1, 0.1, 0.1, ...times(6, 0.004)], true).every((state) => state === "quiet"), "batida enquanto a Lua fala");
  const word = run(new VoiceEar(), [...times(6, 0.004), 0.08, 0.09, 0.07, ...times(12, 0.004)]);
  assert.equal(word.filter((state) => state === "start").length, 1);
  assert.equal(word.filter((state) => state === "end").length, 1);
});

test("falar por cima da Lua continua funcionando e pausa para pensar não encerra a frase", () => {
  const states = run(new VoiceEar(), [...times(6, 0.006), ...times(8, 0.1), ...times(6, 0.006), ...times(5, 0.1), ...times(12, 0.006)], true);
  assert.equal(states.filter((state) => state === "start").length, 1);
  assert.equal(states.filter((state) => state === "end").length, 1);
});

test("ventilador ligado vira som da sala e a voz por cima dele ainda é ouvida", () => {
  const ear = new VoiceEar();
  const fan = run(ear, times(60, 0.03));
  assert.equal(fan.at(-1), "quiet");
  assert.equal(ear.speaking, false);
  assert.ok(run(ear, times(4, 0.12)).includes("start"));
});

function speaker() {
  let clock = 0;
  const log: Array<{ from: number; length: number; at: number; stopped: boolean; end: () => void }> = [];
  const queue = new LuaVoiceQueue({
    now: () => clock,
    play: (samples, _rate, at, onEnded) => {
      const entry = { from: samples[0]!, length: samples.length, at, stopped: false, end: onEnded };
      log.push(entry);
      return () => { entry.stopped = true; };
    },
    onIdle: () => undefined,
  });
  return { queue, log, at: (seconds: number) => { clock = seconds; } };
}
// Each sample carries its own position, so a skipped or repeated stretch shows up.
const voice = (from: number, length: number) => Float32Array.from({ length }, (_, index) => from + index);

test("a voz da Lua espera e continua do ponto em que parou, sem perder o que chegou enquanto isso", () => {
  const { queue, log, at } = speaker();
  queue.add("a", voice(0, 1000), 1000);
  queue.add("a", voice(1000, 1000), 1000);
  at(0.41);
  queue.hold();
  assert.ok(log.every((entry) => entry.stopped));
  assert.equal(queue.talking, false);
  assert.deepEqual(queue.heard(), { itemId: "a", ms: 400 });
  queue.add("a", voice(2000, 500), 1000);
  assert.equal(log.length, 2, "nada toca enquanto espera");
  at(5);
  queue.goOn();
  assert.deepEqual(log.slice(2).map(({ from, length }) => [from, length]), [[400, 600], [1000, 1000], [2000, 500]]);
  assert.equal(queue.talking, true);
});

test("quando a pessoa fala de verdade, o resto da resposta é jogado fora e a próxima toca normal", () => {
  const { queue, log, at } = speaker();
  queue.add("a", voice(0, 1000), 1000);
  at(0.5);
  queue.hold();
  queue.drop();
  assert.equal(queue.heard(), null);
  queue.goOn();
  assert.equal(log.length, 1);
  queue.add("b", voice(0, 100), 1000);
  assert.equal(log.length, 2);
  log[0]!.end();
  assert.equal(queue.talking, true, "o fim atrasado da fala cortada não mexe na nova");
});
