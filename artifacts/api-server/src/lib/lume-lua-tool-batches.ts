/**
 * Runs each contiguous block of audited reads in parallel, while keeping every
 * non-read call sequential. Results remain in the original call order.
 *
 * Callers must convert a tool's failure into that tool's result; this keeps one
 * failed read from rejecting its siblings or the whole batch.
 */
export async function runLuaCallsInReadBatches<T, R>(
  calls: readonly T[],
  isRead: (call: T) => boolean,
  run: (call: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let index = 0;
  while (index < calls.length) {
    if (!isRead(calls[index]!)) {
      results.push(await run(calls[index]!, index));
      index += 1;
      continue;
    }
    const start = index;
    while (index < calls.length && isRead(calls[index]!)) index += 1;
    const batch = calls.slice(start, index);
    results.push(...await Promise.all(batch.map((call, offset) => run(call, start + offset))));
  }
  return results;
}
