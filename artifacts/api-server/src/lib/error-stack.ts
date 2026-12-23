/** Stack frames without the error message, which can sometimes contain user-supplied text. */
export function safeStackFrames(error: unknown): string | undefined {
  if (!(error instanceof Error) || !error.stack) return undefined;
  const frames = error.stack.split("\n").slice(1).join("\n").slice(0, 12_000);
  return frames || undefined;
}
