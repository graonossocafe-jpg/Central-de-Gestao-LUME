import { containsCareRiskSignal } from "./lume-floor-messages";

/**
 * Decides whether what the microphone caught was the person talking to the Lua or just noise.
 * Noise never cuts the Lua off, never gets an answer and leaves the conversation.
 */

/** Phrases the transcriber is known to invent out of silence or background sound. */
const INVENTED = [
  /^legendas?(?: em portugues)?(?: pela comunidade| por)?(?: (?:da |de )?amara(?: ?org)?)?$/,
  /^(?:obrigad[oa] por assistir|inscreva se no canal|ate o proximo video)$/,
];
/** "I'm listening" sounds: while the Lua is talking they mean "go on". */
const GO_ON = /^(?:h+u+m+|h+m+|m+h+m+|u+h+u*m*|u+m+|a+h*a+[nm]*|a+h+[nm]*|h+a+[nm]*)$/;
const ECHO_WORDS = 4;

export function plainWords(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isVoiceNoise(transcript: string, luaWasSaying: string | null): boolean {
  // Anything that may be about someone's safety is always heard.
  if (containsCareRiskSignal(transcript)) return false;
  // Sound descriptions such as "[música]" or "(risos)" are not speech.
  const words = plainWords(transcript.replace(/\[[^\]]*\]|\([^)]*\)/g, " "));
  if (!/[\p{Script=Latin}\p{N}]/u.test(words)) return true;
  if (INVENTED.some((phrase) => phrase.test(words))) return true;
  if (luaWasSaying === null) return false;
  if (words.split(" ").every((word) => GO_ON.test(word))) return true;
  // Her own voice coming back through the speaker.
  return words.split(" ").length >= ECHO_WORDS && ` ${plainWords(luaWasSaying)} `.includes(` ${words} `);
}

/** What was actually heard of a reply cut in the middle, estimated by the share of audio played. */
export function heardPart(text: string, share: number): string {
  if (share >= 1) return text;
  const cut = text.slice(0, Math.max(0, Math.floor(text.length * share)));
  const words = cut.slice(0, cut.lastIndexOf(" ") + 1).trim();
  return words ? `${words}…` : "";
}
