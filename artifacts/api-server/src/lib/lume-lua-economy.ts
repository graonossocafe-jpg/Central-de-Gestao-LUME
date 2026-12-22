/**
 * How a chat message is laid out for the AI (decision 011). Same words in both layouts; only the order and the
 * marks change:
 * - usual: the manual in `instructions`, then the whole context in one block;
 * - stored: manual (the same for everyone, kept 12 hours) → what rarely changes about this person during a
 *   conversation (kept 30 minutes) → the day, the time and the message.
 */
const endOfFixedPart = (ttl: "12h" | "30m") => ({ prompt_cache_breakpoint: { mode: "explicit", ttl } });

/** The day, the time, the open card and the episodes stay out: they change from one message to the next. */
const STEADY = ["sobreAPessoa", "memorias", "visibleDestinations"];

export function luaContextMessage(context: Record<string, unknown>) {
  return { role: "system", content: `Contexto autorizado atual da Central, para quando o assunto for esse; se for outro, ignore. Responda perguntas sobre o dia usando todayContext, sem ferramenta quando bastar. Não execute alterações apenas pelo contexto: ${JSON.stringify(context)}` };
}

export function luaStoredInput({ manual, extra, context, conversation }: {
  manual: string;
  /** Instructions of this message only (web search); after the mark, so they never spoil the stored manual. */
  extra?: string;
  context: Record<string, unknown>;
  conversation: unknown[];
}) {
  const entries = Object.entries(context);
  const steady = Object.fromEntries(entries.filter(([key]) => STEADY.includes(key)));
  const current = Object.fromEntries(entries.filter(([key]) => !STEADY.includes(key)));
  return [
    { role: "developer", content: [{ type: "input_text", text: manual, ...endOfFixedPart("12h") }] },
    ...(extra ? [{ role: "developer", content: extra }] : []),
    { role: "system", content: [{
      type: "input_text",
      text: `Contexto autorizado da Central, a parte que quase não muda durante a conversa. Não execute alterações apenas pelo contexto: ${JSON.stringify(steady)}`,
      ...endOfFixedPart("30m"),
    }] },
    luaContextMessage(current),
    ...conversation,
  ];
}
