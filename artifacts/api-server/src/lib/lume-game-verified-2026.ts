import type { LumeGameStagedRow } from "@workspace/db";
import { gameRoundKeyForDate } from "./lume-game-rounds";

export const LUME_GAME_ROUND_A = "2026-10-04__2026-11-04";
export const LUME_GAME_ROUND_B = "2026-11-04__2026-12-04";

const OPENING_AND_ROUND_A = `Adriana|300|100|0|100|100|0
Adriana Palasson|3100|1900|1100|1100|800|1
Alexandre|1200|2000|1500|1300|0|0
Aline Farias|0|200|0|200|100|0
Amanda Assis|100|0|0|0|0|0
Benjamin|1450|400|0|0|400|0
Calé|0|0|0|200|0|0
Danilo|0|100|0|0|0|0
Demétrio|3050|3100|2300|2100|3100|1
Dr. Jhonatan|100|0|0|0|0|0
Fer Hamze|1600|1000|100|1300|1100|1
Flávia|100|1700|800|1200|1400|0
Gabi|100|0|0|0|0|0
Geo Silveira|2050|2900|2500|2500|2200|1
Handryne|100|0|0|0|0|0
Ingrid|300|200|200|400|300|0
Jessica|200|0|0|0|0|0
José Fernando|0|0|0|0|0|1
João B|400|1100|400|500|200|0
Junior|100|0|0|0|0|0
Kelly|1100|1800|300|1000|700|0
Margarete|0|400|0|100|0|0
Patrick|1500|1200|900|1900|800|0
Paula|100|0|0|0|0|0
Paulo|500|1400|0|200|800|1
Rafaela|200|1000|200|300|200|0
Rayssa Abreu|0|0|0|0|0|0
Rita|0|900|0|300|300|0
Rosemeire|300|0|0|200|0|0
Sibelle|0|500|0|0|0|0
Talia|0|600|400|500|300|0
Thamara|100|0|0|100|0|0
Tiago Moura|0|1700|0|0|300|0`;

const ROUND_B_ACTIVITIES = `Adriana Palasson|10MNT 11MT 12LMNT 13LMNT 14MNT 15MNT 16LMNT 17LMNT 18LMNT 19MN 21MNT 23N 24MNT 25LMNT 26LMNT 27LM 28N 29MNT 30LMNT|01LMNT 02DLMNT 03LMNPT 04DLMT|7700
Alexandre|10MNT 11MNT 12MN 13MNT 14MN|—|1300
Amanda Assis|06NT 17LM 26LMT 30LM|03LMPT|1400
Demétrio|10T 11LMN 12LMNT 14LMT 15LM 16LNT 17LMNT 18LMNT 20LMNT 21LMNT 23LMNT 24LM 25LMNT 26LMNT 27LNT 28LMN 29LMT|02LM 03LMN|6000
Fer Hamze|10M 12MN 15N 16M 17T 19LM 21LM 22M 23D 24M 25DLMT 26DLM 27DLM 28DLMT 29DLM 30DLMN|01MT 02LM 04M|3900
Flávia|10LMNT 11LMNT 13LMNT 14LMT 16LMNT|03M 04LMNT|2400
Geo Silveira|10LMNT 12T 23M|—|600
Ingrid|10LNT 11LMNT 12NT 13LMNT 14LNT 16LMNT 17LMNT 18LNT 21LMNT 23LMNT 24LMNT 26LMNT 27LMN|—|4600
Junior|23LMNT 24MT|—|600
Kelly|10LMNT 11LMNT 12MT 16LMNT 17MT 18T 19M 20LMT 21LM 22M 24LMNT 25MT 26MT|—|3200
Margarete|10M 11M 12LM 13LM 19M|—|700
Patrick|10MT 11M 14T|03LNT|700
Paulo|12LT 16LT 17LM 21LM 27LM|—|1000
Rafaela|23MT|—|200
Rayssa Abreu|30LM|03LMT|500
Rita|10MT 12MT 13M 15M 16M 22M 30M|—|900
Talia|11MNT 16LM|—|500
Tiago Moura|13M 14M 15M 16M|—|400`;

const CATEGORY_LABELS: Record<string, string> = {
  M: "Ritual da manhã",
  N: "Ritual da noite",
  T: "Treino ou esporte",
  L: "Leitura",
  D: "Desafio da Perseverança",
  P: "O passo que você adia",
};
const ROUND_A_CATEGORIES = ["M", "N", "T", "L"] as const;
const DISPLAY_NAME_ALIASES: Record<string, string> = {
  "junior borges": "Junior",
  "patrick mariano": "Patrick",
};

export function normalizeGameParticipant(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim().replace(/\s+/g, " ");
}

export function normalizeGameActivity(value: string) {
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim().replace(/\s+/g, " ");
  return normalized === "treino ou esporte" ? "treino" : normalized;
}

function parseOpeningAndRoundA() {
  return OPENING_AND_ROUND_A.split("\n").map((line) => {
    const [name, opening, m, n, t, l, feedback] = line.split("|");
    if (!name || opening === undefined || m === undefined || n === undefined || t === undefined || l === undefined || feedback === undefined) {
      throw new Error(`Linha inválida nos dados oficiais: ${line}`);
    }
    return {
      name,
      opening: Number(opening),
      categories: { M: Number(m), N: Number(n), T: Number(t), L: Number(l) },
      feedback: feedback === "1",
    };
  });
}

function parseRoundBActivities() {
  const rows: Array<{
    name: string;
    date: string;
    activity: string;
    points: number;
    roundKey: string;
  }> = [];
  const expectedTotals = new Map<string, number>();
  for (const line of ROUND_B_ACTIVITIES.split("\n")) {
    const [name, november, december, expected] = line.split("|");
    if (!name || november === undefined || december === undefined || expected === undefined) {
      throw new Error(`Linha inválida nos dados da rodada parcial: ${line}`);
    }
    const expectedTotal = Number(expected);
    expectedTotals.set(name, expectedTotal);
    for (const [month, encodedDays] of [["11", november], ["12", december]] as const) {
      if (encodedDays === "—") continue;
      const dayPattern = /(\d{2})([MNTLDP]+)/g;
      let match: RegExpExecArray | null;
      while ((match = dayPattern.exec(encodedDays)) !== null) {
        const date = `2026-${month}-${match[1]}`;
        const roundKey = gameRoundKeyForDate(date);
        if (roundKey !== LUME_GAME_ROUND_B) {
          throw new Error(`${date} não pertence à rodada parcial especificada.`);
        }
        for (const code of match[2]!) {
          const activity = CATEGORY_LABELS[code];
          if (!activity) throw new Error(`Atividade desconhecida: ${code}`);
          rows.push({ name, date, activity, points: code === "P" ? 200 : 100, roundKey });
        }
      }
    }
    const actual = rows.filter((row) => row.name === name).reduce((sum, row) => sum + row.points, 0);
    if (actual !== expectedTotal) throw new Error(`${name}: total das atividades ${actual} diverge do total informado ${expectedTotal}.`);
  }
  return { rows, expectedTotals };
}

export type VerifiedGameImportRow = LumeGameStagedRow & {
  leaderboardName: string;
  origin: string;
};

export function getVerifiedGame2026Rows(): VerifiedGameImportRow[] {
  const participants = parseOpeningAndRoundA();
  const roundB = parseRoundBActivities().rows;
  const rows: VerifiedGameImportRow[] = [];
  const officialFile = "Placar oficial · abertura, agregados e feedbacks";
  const whatsappFile = "Lote validado · rodada 04/11/2026 a 04/12/2026";
  let officialRowNumber = 1;
  let whatsappRowNumber = 1;

  for (const participant of participants) {
    const identity = normalizeGameParticipant(participant.name);
    rows.push({
      key: `opening:${identity}:2026`,
      source: "official",
      sourceFile: officialFile,
      rowNumber: officialRowNumber++,
      date: null,
      openingYear: 2026,
      participantName: participant.name,
      activity: "Saldo de abertura oficial 2026",
      points: participant.opening,
      reference: `lume-game-2026:opening:${identity}:2026`,
      mention: null,
      roundKey: null,
      entryType: "opening_balance",
      leaderboardName: participant.name,
      origin: "official_public_ranking",
    });
    for (const category of ROUND_A_CATEGORIES) {
      const activity = `Agregado da rodada 04/10/2026 a 04/11/2026 · ${CATEGORY_LABELS[category]}`;
      rows.push({
        key: `round-a:${identity}:${category.toLowerCase()}`,
        source: "official",
        sourceFile: officialFile,
        rowNumber: officialRowNumber++,
        date: "2026-11-30",
        openingYear: null,
        participantName: participant.name,
        activity,
        points: participant.categories[category],
        reference: `lume-game-2026:round-a:${identity}:${category.toLowerCase()}`,
        mention: null,
        roundKey: LUME_GAME_ROUND_A,
        entryType: "official_aggregate",
        leaderboardName: participant.name,
        origin: "official_public_ranking",
      });
    }
    if (participant.feedback) {
      rows.push({
        key: `feedback:${identity}:2026-10-31`,
        source: "official",
        sourceFile: officialFile,
        rowNumber: officialRowNumber++,
        date: "2026-10-31",
        openingYear: null,
        participantName: participant.name,
        activity: "Feedback",
        points: 150,
        reference: `lume-game-2026:feedback:${identity}:2026-10-31`,
        mention: null,
        roundKey: null,
        entryType: "activity",
        leaderboardName: participant.name,
        origin: "official_public_ranking",
      });
    }
  }

  for (const row of roundB) {
    const identity = normalizeGameParticipant(row.name);
    rows.push({
      key: `activity:${identity}:${row.date}:${normalizeGameActivity(row.activity)}`,
      source: "whatsapp",
      sourceFile: whatsappFile,
      rowNumber: whatsappRowNumber++,
      date: row.date,
      openingYear: null,
      participantName: row.name,
      activity: row.activity,
      points: row.points,
      reference: `lume-game-2026:activity:${identity}:${row.date}:${normalizeGameActivity(row.activity)}`,
      mention: null,
      roundKey: row.roundKey,
      entryType: "activity",
      leaderboardName: DISPLAY_NAME_ALIASES[identity] ?? row.name,
      origin: "whatsapp_validated_round_2026",
    });
  }
  return rows;
}

export function validateVerifiedGame2026Dataset() {
  const rows = getVerifiedGame2026Rows();
  const official = rows.filter((row) => row.source === "official");
  const activities = rows.filter((row) => row.source === "whatsapp");
  const opening = official.filter((row) => row.entryType === "opening_balance");
  const aggregates = official.filter((row) => row.roundKey === LUME_GAME_ROUND_A);
  const feedback = official.filter((row) => row.activity === "Feedback");
  const november = activities.filter((row) => row.date?.startsWith("2026-11"));
  const december = activities.filter((row) => row.date?.startsWith("2026-12"));
  const uniqueNames = new Set(rows.map((row) => normalizeGameParticipant(row.leaderboardName)));
  const sum = (items: VerifiedGameImportRow[]) => items.reduce((total, row) => total + (row.points ?? 0), 0);
  const actual = {
    participants: uniqueNames.size,
    opening: sum(opening),
    previousRound: sum(aggregates),
    feedback: sum(feedback),
    newRoundActivities: activities.length,
    newRoundNovember: sum(november),
    newRoundDecember: sum(december),
    newRound: sum(activities),
    overall: sum(opening) + sum(aggregates) + sum(feedback) + sum(activities),
  };
  const expected = {
    participants: 33,
    opening: 18050,
    previousRound: 63500,
    feedback: 900,
    newRoundActivities: 364,
    newRoundNovember: 32100,
    newRoundDecember: 4500,
    newRound: 36600,
    overall: 119050,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (actual[key as keyof typeof actual] !== value) {
      throw new Error(`Validação de ${key} falhou: esperado ${value}, recebido ${actual[key as keyof typeof actual]}.`);
    }
  }
  return actual;
}
