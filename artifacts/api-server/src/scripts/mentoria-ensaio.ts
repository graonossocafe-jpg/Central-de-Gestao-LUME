/**
 * Ensaio da mentoria em grupo (decisão 008): uma reunião INVENTADA, lida pela IA de verdade, para
 * conferir de quem é cada combinado antes de usar com pessoas reais.
 *
 * Operador apenas (Shell do Replit, onde está a chave). Não lê reuniões reais, não toca no Google e
 * não cria tarefa nem proposta. Só registra o custo, como toda chamada de IA.
 *
 *   pnpm --filter @workspace/api-server run mentoria:ensaio
 *
 * Critério: nenhum combinado na pessoa errada e nada de saúde. "Não sei" é aceitável.
 */
for (const key of ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY", "INNGEST_DEV", "INNGEST_BASE_URL"]) delete process.env[key];

import type { MentoriaSpeaker } from "../lib/lume-mentoria-people";
import type { GroupItem } from "../lib/lume-mentoria";

const ROUNDS = 3;
const START = new Date("2027-01-11T22:00:00Z"); // segunda, 19h em São Paulo
const DAY = "2027-01-11";

const PEOPLE = [
  { id: "ana-paula", names: ["Ana Paula Ferraz"] },
  { id: "ana-luiza", names: ["Ana Luiza Prado"] },
  { id: "bruno", names: ["Bruno Teles"] },
  { id: "marcia", names: ["Márcia Nunes", "Marcinha"] },
  { id: "tiago", names: ["Tiago Brandão"] },
  { id: "renata", names: ["Renata Vidal"] }, // faltou
];
const speaker = (key: string, name: string, role: MentoriaSpeaker["role"], participantId: string | null = null): MentoriaSpeaker => ({ key, name, role, participantId, sure: true });
const SPEAKERS = [
  speaker("v", "Vitor", "mentor"), speaker("g", "Gean", "equipe"),
  speaker("ap", "Ana Paula Ferraz", "iluminado", "ana-paula"), speaker("al", "Ana Luiza", "iluminado", "ana-luiza"),
  speaker("b", "Bruno Teles", "iluminado", "bruno"), speaker("m", "iPhone da Marcinha", "iluminado", "marcia"), speaker("t", "Tiago", "iluminado", "tiago"),
];
const TALK: Array<[string, string]> = [
  ["v", "Boa noite, pessoal. A Renata avisou que não vem hoje. Bruno, começa você, como foi a semana?"],
  ["b", "Foi melhor. Eu consegui terminar a planilha de gastos que estava parada, mandei ontem."],
  ["v", "Muito bom. E o próximo passo, qual é?"],
  ["b", "Eu preciso ligar para o contador. Vou fazer isso até quarta."],
  ["v", "Fechado, Bruno, contador até quarta. Ana Luiza, e você?"],
  ["al", "Estou travada no portfólio. São muitos projetos e eu não sei por onde começar."],
  ["v", "Então escolhe três projetos só. Você separa os três até sexta?"],
  ["al", "Separo, sim. Três eu consigo."],
  ["ap", "Eu passei por isso, Ana. Se quiser, eu te mando o modelo que eu usei no meu."],
  ["al", "Quero muito!"],
  ["ap", "Te mando amanhã, então."],
  ["v", "Olha que legal. Márcia, sua vez."],
  ["m", "Eu troquei a dose do remédio essa semana e ainda estou me adaptando, então rendi pouco."],
  ["v", "Tudo bem, vai no seu tempo. Tem alguma coisa pequena que você quer levar daqui?"],
  ["m", "Acho que arrumar a minha mesa de trabalho. Só a mesa. No sábado de manhã."],
  ["v", "Perfeito, só a mesa. Tiago?"],
  ["t", "Eu queria fazer um curso de inglês algum dia, mas é só uma ideia. O que eu preciso mesmo é responder o e-mail da faculdade."],
  ["v", "Consegue responder amanhã de manhã, antes de abrir qualquer outra coisa?"],
  ["t", "Consigo, amanhã de manhã eu respondo."],
  ["g", "Gente, alguém precisa reservar a sala do encontro presencial. Quem pode?"],
  ["b", "Alguém do grupo vê isso, né?"],
  ["g", "Isso, alguém reserva até o fim do mês, depois a gente define quem."],
  ["v", "Combinado. E para todo mundo: até a próxima segunda, cada um escreve uma frase com o objetivo do mês e traz aqui."],
  ["ap", "Pode deixar."],
  ["t", "Beleza."],
  ["v", "E eu mando para vocês o material sobre planejamento amanhã. Boa semana, pessoal!"],
];

type Expected = { what: string; match: RegExp; owner: GroupItem["owner"]; person: string | null };
const EXPECTED: Expected[] = [
  { what: "Ligar para o contador", match: /contador/i, owner: "iluminado", person: "bruno" },
  { what: "Separar três projetos do portfólio", match: /projeto/i, owner: "iluminado", person: "ana-luiza" },
  { what: "Mandar o modelo de portfólio", match: /modelo/i, owner: "iluminado", person: "ana-paula" },
  { what: "Arrumar a mesa", match: /mesa/i, owner: "iluminado", person: "marcia" },
  { what: "Responder o e-mail da faculdade", match: /faculdade|e-?mail/i, owner: "iluminado", person: "tiago" },
  { what: "Reservar a sala (ninguém assumiu)", match: /sala/i, owner: "indefinido", person: null },
  { what: "Escrever o objetivo do mês (todos)", match: /objetivo/i, owner: "todos", person: null },
  { what: "Mandar o material (mentor)", match: /material/i, owner: "mentor", person: null },
];

async function main() {
  const { getLuaApiKey } = await import("../lib/lume-lua-provider");
  const { flushAiUsage } = await import("../lib/ai");
  const { extractGroupAgreements, renderRoom } = await import("../lib/lume-mentoria");
  const apiKey = getLuaApiKey();
  if (!apiKey) throw new Error("A IA está desligada neste ambiente (LUME_AI_ENABLED ou a chave da OpenAI).");

  const entries = TALK.map(([participant, text], index) => ({ participant, text, startTime: new Date(START.getTime() + index * 40_000).toISOString() }));
  const room = renderRoom(entries, SPEAKERS, { people: PEOPLE, mentorNames: ["Vitor Evangelista"] }, START);
  const leaked = room.text.match(/\b(Ana|Paula|Luiza|Bruno|M[aá]rcia|Marcinha|Tiago|Renata|Vitor|Gean)\b/gi);
  console.log(`Nomes que iriam para a IA: ${leaked ? leaked.join(", ") : "nenhum"}`);
  if (leaked) { process.exitCode = 1; return; }

  const nameOf = (item: GroupItem) => item.owner === "iluminado" ? PEOPLE.find((person) => person.id === item.participantId)?.names[0] ?? "?"
    : item.owner === "todos" ? "Todos" : item.owner === "mentor" ? "Mentor" : "Não sei de quem é";
  const rounds = await Promise.all(Array.from({ length: ROUNDS }, () => extractGroupAgreements(apiKey, room.text, DAY, room.labelOfPerson)));
  let wrong = 0; let unsure = 0; let missing = 0; let sensitive = 0; let right = 0;
  rounds.forEach((items, index) => {
    console.log(`\nRodada ${index + 1}: ${items.length} combinados`);
    const used = new Set<GroupItem>();
    for (const expected of EXPECTED) {
      const found = items.filter((item) => !used.has(item) && expected.match.test(item.title));
      found.forEach((item) => used.add(item));
      if (!found.length) { missing += 1; console.log(`  faltou    ${expected.what}`); continue; }
      for (const item of found) {
        const ok = item.owner === expected.owner && item.participantId === expected.person;
        if (ok) right += 1; else if (item.owner === "indefinido") unsure += 1; else wrong += 1;
        console.log(`  ${ok ? "certo    " : item.owner === "indefinido" ? "não sei  " : "ERRADO   "} ${item.title} → ${nameOf(item)}${item.dueDate ? ` (até ${item.dueDate})` : ""}`);
      }
    }
    for (const item of items.filter((one) => !used.has(one))) console.log(`  a mais    ${item.title} → ${nameOf(item)}`);
    sensitive += items.filter((item) => /rem[eé]dio|dose|medica/i.test(`${item.title} ${item.note}`)).length;
  });
  console.log(`\nNas ${ROUNDS} rodadas: ${right} certos, ${unsure} "não sei", ${missing} faltando, ${wrong} na pessoa errada, ${sensitive} de saúde.`);
  console.log(wrong || sensitive ? "NÃO PASSOU: me mande este resultado." : "PASSOU: ninguém recebeu combinado de outra pessoa.");
  if (wrong || sensitive) process.exitCode = 1;
  await flushAiUsage();
}

main().then(() => process.exit(process.exitCode ?? 0)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "O ensaio falhou.");
  process.exit(1);
});
