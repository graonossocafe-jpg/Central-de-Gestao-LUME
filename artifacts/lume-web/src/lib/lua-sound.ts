type AudioContextConstructor = new () => AudioContext;
let context: AudioContext | null = null;

/**
 * A soft bell made in the browser, so touching the Lua feels alive. Only ever played right after a tap.
 * "open" rises in three notes; "listen" is a shorter two-note cue for when the Lua starts listening.
 */
export function playLuaChime(kind: 'open' | 'listen' = 'open') {
  try {
    const audioWindow = window as unknown as { AudioContext?: AudioContextConstructor; webkitAudioContext?: AudioContextConstructor };
    const Context = audioWindow.AudioContext ?? audioWindow.webkitAudioContext;
    if (!Context) return;
    context ??= new Context();
    const ctx = context;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const notes = kind === 'open' ? [523.25, 783.99, 1046.5] : [659.25, 987.77];
    const master = ctx.createGain();
    master.gain.value = 0.11;
    master.connect(ctx.destination);
    notes.forEach((frequency, index) => {
      const start = now + index * 0.075;
      for (const [type, detune, level] of [['sine', 0, 1], ['triangle', 7, 0.25]] as const) {
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = type;
        oscillator.frequency.value = frequency;
        oscillator.detune.value = detune;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(level / notes.length, start + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.1);
        oscillator.connect(gain);
        gain.connect(master);
        oscillator.start(start);
        oscillator.stop(start + 1.2);
      }
    });
  } catch {
    // Sound is a nicety: a browser without audio simply stays quiet.
  }
}
