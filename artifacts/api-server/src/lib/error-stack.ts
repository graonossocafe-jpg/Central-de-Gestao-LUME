const FRAME = /^\s+at .*(?::\d+:\d+\)?|\(<anonymous>\)|\(native\))$/u;

/**
 * Where in the code an error happened, never its message. Messages often span several lines
 * (a refused query lists its values, a validation lists what was typed), so the whole message is
 * cut first and only real "at file:line" lines are kept.
 */
export function safeStackFrames(error: unknown): string | undefined {
  if (!(error instanceof Error) || !error.stack) return undefined;
  const messageAt = error.message ? error.stack.indexOf(error.message) : -1;
  const body = messageAt < 0 ? error.stack : error.stack.slice(messageAt + error.message.length);
  const frames = body.split("\n").filter((line) => FRAME.test(line)).join("\n").slice(0, 12_000);
  return frames || undefined;
}
