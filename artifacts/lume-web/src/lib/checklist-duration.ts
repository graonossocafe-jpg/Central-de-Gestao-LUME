/** Recognizes an explicit duration suffix without interpreting other task numbers. */
export function parseChecklistDuration(value: string): { title: string; minutes: number } | null {
  const match = value.trim().match(/^(.*?)\s+(\d+)\s*(minutos?|mim|min|m|horas?|h)(?:\s*(\d+)\s*(?:minutos?|mim|min|m))?$/i);
  if (!match || !match[1]?.trim()) return null;
  const hours = /^h/i.test(match[3]!);
  if (match[4] !== undefined && !hours) return null;
  return {
    title: match[1].trim(),
    minutes: Number(match[2]) * (hours ? 60 : 1) + Number(match[4] ?? 0),
  };
}
