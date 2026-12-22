/**
 * The Lua's ear and voice in a call, without any browser dependency so both can be tested.
 * The ear only decides that someone MAY be speaking; whether it was speech or noise is
 * decided by the server, from the transcription. Until then her voice waits, it is not lost.
 */

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Sustained sound needed before it counts, so a click, a cough or a door does not. */
const START_MS = 160;
/** More is asked while the Lua talks: her own sound leaks into the microphone. */
const START_OVER_LUA_MS = 300;
/** A pause to think is not the end of a sentence. */
export const END_OF_SPEECH_MS = 700;
/** The quietest moment of this window is the sound of the room (speech always has small gaps). */
const ROOM_WINDOW_MS = 3_000;

export type EarState = 'quiet' | 'start' | 'speech' | 'end';

export class VoiceEar {
  speaking = false;
  private loudMs = 0;
  private quietMs = 0;
  private room: Array<{ rms: number; ms: number }> = [];

  threshold(luaTalking: boolean): number {
    const floor = this.room.length ? Math.min(...this.room.map((frame) => frame.rms)) : 0;
    const quiet = clamp(floor * 2.2, 0.018, 0.045);
    return luaTalking ? clamp(quiet * 1.8, 0.035, 0.08) : quiet;
  }

  hear(rms: number, ms: number, luaTalking: boolean): EarState {
    this.room.push({ rms, ms });
    let total = this.room.reduce((sum, frame) => sum + frame.ms, 0);
    while (this.room.length > 1 && total - this.room[0]!.ms >= ROOM_WINDOW_MS) total -= this.room.shift()!.ms;

    if (this.speaking) {
      this.quietMs = rms >= this.threshold(false) * 0.7 ? 0 : this.quietMs + ms;
      if (this.quietMs < END_OF_SPEECH_MS) return 'speech';
      this.reset();
      return 'end';
    }
    this.loudMs = rms >= this.threshold(luaTalking) ? this.loudMs + ms : Math.max(0, this.loudMs - ms);
    if (this.loudMs < (luaTalking ? START_OVER_LUA_MS : START_MS)) return 'quiet';
    this.speaking = true;
    this.quietMs = 0;
    return 'start';
  }

  reset() {
    this.speaking = false;
    this.loudMs = 0;
    this.quietMs = 0;
  }
}

type Chunk = { itemId: string; fromMs: number; samples: Float32Array<ArrayBuffer>; rate: number };
type Playing = Chunk & { startsAt: number; stop: () => void };

export type VoiceOutput = {
  /** Seconds, on the same clock used to schedule. */
  now: () => number;
  play: (samples: Float32Array<ArrayBuffer>, rate: number, at: number, onEnded: () => void) => () => void;
  onIdle: () => void;
};

/** Her voice, piece by piece: it can wait, go on from the same point or be dropped. */
export class LuaVoiceQueue {
  private playing: Playing[] = [];
  private waiting: Chunk[] = [];
  private received = new Map<string, number>();
  private cursor = 0;
  private held = false;

  private readonly output: VoiceOutput;

  constructor(output: VoiceOutput) { this.output = output; }

  get talking(): boolean { return this.playing.length > 0; }

  add(itemId: string, samples: Float32Array<ArrayBuffer>, rate: number) {
    if (!samples.length) return;
    const fromMs = this.received.get(itemId) ?? 0;
    this.received.set(itemId, fromMs + samples.length / rate * 1_000);
    const chunk = { itemId, fromMs, samples, rate };
    if (this.held) this.waiting.push(chunk);
    else this.schedule(chunk);
  }

  hold() {
    if (this.held) return;
    this.held = true;
    const now = this.output.now();
    const cut = this.playing;
    this.playing = [];
    this.cursor = 0;
    const left: Chunk[] = [];
    for (const { stop, startsAt, ...chunk } of cut) {
      stop();
      const played = Math.max(0, Math.round((now - startsAt) * chunk.rate));
      if (played >= chunk.samples.length) continue;
      left.push({ ...chunk, fromMs: chunk.fromMs + played / chunk.rate * 1_000, samples: chunk.samples.slice(played) });
    }
    this.waiting = [...left, ...this.waiting];
  }

  /** Where she stopped, or null when there was nothing left to say. */
  heard(): { itemId: string; ms: number } | null {
    const next = this.waiting[0];
    return next ? { itemId: next.itemId, ms: Math.floor(next.fromMs) } : null;
  }

  goOn() {
    if (!this.held) return;
    this.held = false;
    const left = this.waiting;
    this.waiting = [];
    for (const chunk of left) this.schedule(chunk);
  }

  drop() {
    const cut = this.playing;
    this.playing = [];
    this.waiting = [];
    this.received.clear();
    this.cursor = 0;
    for (const { stop } of cut) stop();
  }

  private schedule(chunk: Chunk) {
    const startsAt = Math.max(this.output.now() + 0.01, this.cursor);
    this.cursor = startsAt + chunk.samples.length / chunk.rate;
    const entry: Playing = { ...chunk, startsAt, stop: () => undefined };
    this.playing.push(entry);
    entry.stop = this.output.play(chunk.samples, chunk.rate, startsAt, () => {
      const index = this.playing.indexOf(entry);
      if (index < 0) return;
      this.playing.splice(index, 1);
      if (!this.playing.length) this.output.onIdle();
    });
  }
}
