/**
 * Who was in the meeting, and how each person appears to the model (decisão 008, mentoria em grupo).
 *
 * Pure functions, no database and no network. The rule that matters most: when it is not certain who
 * someone is, it stays unsure and the mentor says it. A wrong person would receive someone else's agreements.
 */

export function normalizeForMatch(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

function nameTokens(name: string) {
  return normalizeForMatch(name).split(" ").filter((token) => token.length >= 3);
}

/** A Meet display name is the Iluminado's when it shares the first name (and the last, if both have one). */
export function isSameName(displayName: string, personName: string) {
  const a = nameTokens(displayName);
  const b = nameTokens(personName);
  if (!a.length || !b.length || a[0] !== b[0]) return false;
  return a.length === 1 || b.length === 1 || a.at(-1) === b.at(-1) || b.includes(a.at(-1)!);
}

export type SpeakerRole = "mentor" | "equipe" | "iluminado" | "convidado";
/** One person as the Meet saw them. `sure: false` means the mentor still has to confirm who it is. */
export type MentoriaSpeaker = {
  key: string;
  name: string;
  role: SpeakerRole | null;
  participantId: string | null;
  sure: boolean;
};
export type MeetPerson = { key: string; name: string; googleUserId: string | null };
export type KnownPerson = { id: string; name: string };

/** Google account id → who it is. */
export type KnownAccounts = Map<string, { role: "mentor" | "equipe" } | { role: "iluminado"; participantId: string }>;

/**
 * Decides who each person in the room is: first by the Google account, then by a name that matches
 * exactly one invited Iluminado and nobody else. Anything weaker is only a suggestion.
 */
export function resolveSpeakers(room: MeetPerson[], known: {
  accounts: KnownAccounts;
  mentorName: string;
  invitedIds: string[];
  people: KnownPerson[];
}): MentoriaSpeaker[] {
  return room.map(({ key, name, googleUserId }) => {
    const account = googleUserId ? known.accounts.get(googleUserId) : undefined;
    if (account) {
      return { key, name, role: account.role, participantId: account.role === "iluminado" ? account.participantId : null, sure: true };
    }
    const matches = known.people.filter((person) => isSameName(name, person.name));
    if (!matches.length && known.mentorName && isSameName(name, known.mentorName)) {
      return { key, name, role: "mentor", participantId: null, sure: true };
    }
    if (matches.length === 1) {
      const id = matches[0]!.id;
      return { key, name, role: "iluminado", participantId: id, sure: known.invitedIds.includes(id) };
    }
    // Two people with that name: the invited one is a good guess, but still a guess.
    const invited = matches.filter((person) => known.invitedIds.includes(person.id));
    const guess = invited.length === 1 ? invited[0]!.id : null;
    return { key, name, role: guess ? "iluminado" : null, participantId: guess, sure: false };
  });
}

export function iluminadosIn(speakers: MentoriaSpeaker[]) {
  return [...new Set(speakers.flatMap((item) => item.role === "iluminado" && item.participantId ? [item.participantId] : []))];
}

export type ReadingPlan =
  | { kind: "um"; participantId: string; speakers: MentoriaSpeaker[] }
  | { kind: "grupo"; participantIds: string[]; speakers: MentoriaSpeaker[] }
  | { kind: "perguntar"; speakers: MentoriaSpeaker[] };

/** Read now (one Iluminado or a group) or ask the mentor who was there. */
export function planReading(speakers: MentoriaSpeaker[], invitedIds: string[]): ReadingPlan {
  const here = iluminadosIn(speakers);
  const only = invitedIds.length === 1 ? invitedIds[0]! : null;
  // The usual one-to-one: two people at most, and nobody looks like another Iluminado.
  if (only && speakers.length <= 2 && here.every((id) => id === only)) {
    const mentor = speakers.find((item) => item.role === "mentor" && item.sure);
    const other = speakers.find((item) => item !== mentor);
    const known = mentor && other
      ? speakers.map((item) => item === other ? { ...item, role: "iluminado" as const, participantId: only, sure: true } : item)
      : [];
    return { kind: "um", participantId: only, speakers: known };
  }
  if (!speakers.length || !here.length || speakers.some((item) => !item.sure)) return { kind: "perguntar", speakers };
  return here.length === 1
    ? { kind: "um", participantId: here[0]!, speakers }
    : { kind: "grupo", participantIds: here, speakers };
}

// ---------------------------------------------------------------------------------------------
// Names out: the model reads "Iluminado 1", never a name
// ---------------------------------------------------------------------------------------------

export function redactContacts(value: string) {
  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[contato]")
    .replace(/\b(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?9?\d{4}[-.\s]?\d{4}\b/g, "[contato]")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[documento]");
}

/** Not "e": in speech it joins two people ("Ana e Carlos"), not two halves of a name. */
const CONNECTORS = new Set(["da", "de", "do", "das", "dos", "del", "di", "van", "von"]);
/** Words that appear in Meet display names and are not names of people. */
const NOT_NAMES = new Set([
  "iphone", "ipad", "android", "galaxy", "samsung", "motorola", "moto", "xiaomi", "redmi", "macbook", "mac", "notebook", "computador",
  "celular", "telefone", "pc", "tablet", "user", "usuario", "guest", "convidado", "lume", "mentor", "mentoria", "iluminado", "equipe",
  "eu", "meu", "minha", "dra", "dr", "sr", "sra",
]);

/** What to call someone in the mentor's own notes: the first name, or all of it when it is "iPhone da Ju". */
export function shownFirstName(name: string) {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return (NOT_NAMES.has(normalizeForMatch(first)) ? name.trim() : first).slice(0, 40);
}

type NameRule = { labels: Set<string>; first: boolean };

/** Someone who was not in the room but may be mentioned. */
export const ABSENT_LABEL = "outra pessoa";
/** Every name the person is known by: the registered name, the nickname and what the Meet showed. */
export type NamedPerson = { label: string; names: string[] };

/** Builds the function that replaces names by labels. A name that fits two people becomes "A ou B", never a guess. */
export function buildNameRedactor(people: NamedPerson[]) {
  const rules = new Map<string, NameRule>();
  for (const person of people) {
    for (const name of person.names) {
      const tokens = normalizeForMatch(name).split(" ").filter((token) => token.length >= 2 && !/^\d+$/.test(token) && !CONNECTORS.has(token) && !NOT_NAMES.has(token));
      tokens.forEach((token, index) => {
        const rule = rules.get(token) ?? { labels: new Set<string>(), first: false };
        rule.labels.add(person.label);
        rule.first ||= index === 0 && person.label !== ABSENT_LABEL;
        rules.set(token, rule);
      });
    }
  }
  const ruleFor = (word: string) => {
    const token = normalizeForMatch(word);
    const rule = rules.get(token);
    if (!rule) return null;
    // "costa", "rosa" and "ju" in lower case are ordinary words; a first name counts either way.
    const capitalised = /^\p{Lu}/u.test(word);
    return capitalised || (rule.first && token.length >= 4) ? rule : null;
  };
  return (value: string) => {
    const text = redactContacts(value);
    const found = [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((match) => ({ word: match[0], start: match.index, end: match.index + match[0].length }));
    let out = "";
    let at = 0;
    for (let index = 0; index < found.length; index += 1) {
      const rule = ruleFor(found[index]!.word);
      if (!rule) continue;
      let labels = [...rule.labels];
      let last = index;
      // "Joana de Souza" is one person: the words together narrow down who it is.
      for (;;) {
        let next = last + 1;
        if (found[next] && CONNECTORS.has(found[next]!.word.toLowerCase())) next += 1;
        const candidate = found[next];
        if (!candidate || !/^\s+$/.test(text.slice(found[last]!.end, found[last + 1]!.start)) || !/^\s+$/.test(text.slice(found[next - 1]!.end, candidate.start))) break;
        const following = ruleFor(candidate.word);
        const shared = following ? labels.filter((label) => following.labels.has(label)) : [];
        if (!shared.length) break;
        labels = shared;
        last = next;
      }
      // A name said in the room is someone in the room, unless the surname says otherwise.
      const present = labels.filter((label) => label !== ABSENT_LABEL);
      if (present.length) labels = present;
      out += text.slice(at, found[index]!.start) + labels.sort().join(" ou ");
      at = found[last]!.end;
      index = last;
    }
    return out + text.slice(at);
  };
}

/** The label each speaker gets in the text, and the Iluminado behind each "Iluminado N". */
export function labelSpeakers(speakers: MentoriaSpeaker[]) {
  const ids = iluminadosIn(speakers);
  const labelOfPerson = new Map(ids.map((id, index) => [id, ids.length === 1 ? "Iluminado" : `Iluminado ${index + 1}`]));
  const guests = speakers.filter((item) => item.role === "convidado");
  const labelOfKey = new Map(speakers.map((item) => [item.key,
    item.role === "iluminado" && item.participantId ? labelOfPerson.get(item.participantId)!
      : item.role === "mentor" ? "Mentor"
        : item.role === "equipe" ? "Equipe"
          : item.role === "convidado" ? (guests.length === 1 ? "Convidado" : `Convidado ${guests.indexOf(item) + 1}`)
            : "Participante"]));
  return { labelOfPerson, labelOfKey };
}
