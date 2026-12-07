import assert from "node:assert/strict";
import { test } from "node:test";
import express, { type ErrorRequestHandler } from "express";
import type { LumeGameStagedRow } from "@workspace/db";
import {
  gameEntryIsInPeriod,
  gameEventKey,
  publicGameParticipants,
  reconcileGameImport,
} from "../lib/lume-game-reconciliation";
import { buildGameRounds, gameRoundKeyForDate } from "../lib/lume-game-rounds";
import {
  getVerifiedGame2026Rows,
  LUME_GAME_ROUND_A,
  LUME_GAME_ROUND_B,
  validateVerifiedGame2026Dataset,
} from "../lib/lume-game-verified-2026";
import { HttpError, type Context, type Role } from "../lib/lume-context";
import importsRouter from "../routes/lume-game-imports";

type Options = Parameters<typeof reconcileGameImport>[0];
type Participant = Options["participants"][number];
type Entry = Options["entries"][number];

const person = (id: string, name = "Pessoa Teste") => ({
  id,
  scope: "demo-fake",
  ownerId: null,
  name,
  email: "",
  productId: "jornada",
  status: "active",
  goal: "",
  pointA: "",
  pointB: "",
  mentor: "",
  color: "",
  onboardingProgress: 0,
  version: 1,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
}) as Participant;

const row = (overrides: Partial<LumeGameStagedRow> = {}): LumeGameStagedRow => ({
  key: "official:sample.csv:2",
  source: "official",
  sourceFile: "sample.csv",
  rowNumber: 2,
  date: "2026-11-05",
  participantName: "Pessoa Teste",
  activity: "Leitura",
  points: 100,
  reference: null,
  mention: null,
  roundKey: null,
  entryType: "activity",
  openingYear: null,
  ...overrides,
});

const entry = (overrides: Partial<Entry> = {}): Entry => ({
  id: "entry-1",
  scope: "demo-fake",
  participantId: "person-1",
  leaderboardName: null,
  action: "Leitura",
  ruleVersion: 0,
  points: 100,
  effectiveDate: "2026-11-05",
  openingYear: null,
  status: "validated",
  origin: "official",
  sourceKey: "existing-source",
  entryType: "activity",
  eventKey: null,
  roundKey: null,
  createdBy: "fake-manager",
  createdAt: new Date("2026-11-05T12:00:00.000Z"),
  ...overrides,
}) as Entry;

const reconcile = ({
  rows,
  participants = [person("person-1")],
  entries = [],
  mappings = rows.map((item) => ({ rowKey: item.key, participantId: "person-1" })),
  decisions = [],
  oncePerRoundActivities = [],
}: Partial<Options> & { rows: LumeGameStagedRow[] }) => reconcileGameImport({
  rows,
  participants,
  entries,
  importRecords: [],
  mappings,
  decisions,
  oncePerRoundActivities,
});

test("identical activity across official and WhatsApp counts once", () => {
  const official = row();
  const whatsapp = row({ key: "whatsapp:sample.csv:2", source: "whatsapp" });
  const result = reconcile({ rows: [official, whatsapp] });
  assert.deepEqual(result.rows.map((item) => item.status), ["new", "duplicate"]);
  assert.equal(result.summary.newRows, 1);
  assert.equal(result.summary.duplicates, 1);
  assert.equal(result.summary.pointsToApply, 100);
});

test("activity aliases deduplicate under the same participant, date, and action", () => {
  const official = row({ activity: "Treino" });
  const whatsapp = row({ key: "whatsapp:sample.csv:2", source: "whatsapp", activity: "Treino ou esporte" });
  const result = reconcile({ rows: [official, whatsapp] });
  assert.deepEqual(result.rows.map((item) => item.status), ["new", "duplicate"]);
  assert.equal(result.summary.pointsToApply, 100);
});

test("conflicting points across origins stay out of the proposed total", () => {
  const official = row();
  const whatsapp = row({ key: "whatsapp:sample.csv:2", source: "whatsapp", points: 80 });
  const result = reconcile({ rows: [official, whatsapp] });
  assert.deepEqual(result.rows.map((item) => item.status), ["conflict", "conflict"]);
  assert.equal(result.summary.pointsToApply, 0);
});

test("homonyms are never auto-linked", () => {
  const duplicateA = person("person-a", "Ana Teste");
  const duplicateB = person("person-b", "Ana Teste");
  const rowToLink = row({ participantName: "Ana Teste" });
  const result = reconcile({ rows: [rowToLink], participants: [duplicateA, duplicateB], mappings: [] });
  assert.equal(result.rows[0]?.status, "unlinked");
  assert.equal(result.rows[0]?.participantId, null);
  assert.equal(result.rows[0]?.suggestedParticipantId, null);
  assert.equal(result.rows[0]?.participantOptions.length, 2);
});

test("reimport of a validated event is classified as duplicate", () => {
  const candidate = row();
  const result = reconcile({ rows: [candidate], entries: [entry({ eventKey: gameEventKey(candidate, "person-1", []) })] });
  assert.equal(result.rows[0]?.status, "duplicate");
  assert.equal(result.summary.newRows, 0);
  assert.equal(result.summary.pointsToApply, 0);
});

test("an opening balance counts annually and cumulatively, never monthly", () => {
  const opening = { entryType: "opening_balance", effectiveDate: null, openingYear: 2026, roundKey: null } as const;
  assert.equal(gameEntryIsInPeriod(opening, "monthly", "2026-11"), false);
  assert.equal(gameEntryIsInPeriod(opening, "yearly", "2026"), true);
  assert.equal(gameEntryIsInPeriod(opening, "yearly", "2027"), false);
  assert.equal(gameEntryIsInPeriod(opening, "perpetual", "ignored"), true);
  assert.equal(gameEntryIsInPeriod({ entryType: "official_aggregate", effectiveDate: "2026-10-31", openingYear: null, roundKey: null }, "monthly", "2026-10"), true);
  assert.equal(gameEntryIsInPeriod({ entryType: "official_aggregate", effectiveDate: "2026-10-31", openingYear: null, roundKey: null }, "monthly", "2026-11"), false);
  assert.equal(gameEntryIsInPeriod({ entryType: "official_aggregate", effectiveDate: "2026-11-30", openingYear: null, roundKey: LUME_GAME_ROUND_A }, "monthly", "2026-11"), false);
  assert.equal(gameEntryIsInPeriod({ entryType: "official_aggregate", effectiveDate: "2026-11-30", openingYear: null, roundKey: LUME_GAME_ROUND_A }, "round", LUME_GAME_ROUND_A), true);
});

test("round boundaries assign day 4 to the cycle that closes, only once", () => {
  assert.equal(gameRoundKeyForDate("2026-11-04"), LUME_GAME_ROUND_A);
  assert.equal(gameRoundKeyForDate("2026-11-05"), LUME_GAME_ROUND_B);
  assert.equal(gameRoundKeyForDate("2026-12-04"), LUME_GAME_ROUND_B);
  assert.equal(gameRoundKeyForDate("2026-12-05"), "2026-12-04__2027-01-04");
  assert.equal(gameRoundKeyForDate("2026-02-30"), null);
});

test("the verified 2026 dataset matches its exact points, dates, and participant totals", () => {
  assert.deepEqual(validateVerifiedGame2026Dataset(), {
    participants: 33,
    opening: 18050,
    previousRound: 63500,
    feedback: 900,
    newRoundActivities: 364,
    newRoundNovember: 32100,
    newRoundDecember: 4500,
    newRound: 36600,
    overall: 119050,
  });
  const rows = getVerifiedGame2026Rows();
  const roundEntries = rows.filter((item) => item.roundKey === LUME_GAME_ROUND_A || item.roundKey === LUME_GAME_ROUND_B)
    .map((item, index) => ({
      id: `fixture-${index}`,
      scope: "fixture",
      participantId: null,
      leaderboardName: item.leaderboardName,
      action: item.activity,
      ruleVersion: 0,
      points: item.points!,
      effectiveDate: item.date,
      openingYear: null,
      status: "validated",
      origin: item.origin,
      sourceKey: item.key,
      entryType: item.entryType,
      eventKey: null,
      roundKey: item.roundKey,
      createdBy: null,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
    } as Entry));
  const rounds = buildGameRounds(roundEntries);
  assert.deepEqual(rounds.map((round) => [round.key, round.points]), [
    [LUME_GAME_ROUND_B, 36600],
    [LUME_GAME_ROUND_A, 63500],
  ]);
});

test("legacy labels require an explicit choice and stay separate from accounts", () => {
  const candidate = row({ participantName: "Patrick Mariano" });
  const unresolved = reconcile({ rows: [candidate], mappings: [] });
  assert.equal(unresolved.rows[0]?.status, "unlinked");
  const accepted = reconcile({
    rows: [candidate],
    mappings: [],
    decisions: [{ rowKey: candidate.key, action: "accept_legacy", leaderboardName: "Patrick" }],
  });
  assert.equal(accepted.rows[0]?.status, "new");
  assert.equal(accepted.rows[0]?.participantId, null);
  assert.equal(accepted.rows[0]?.leaderboardName, "Patrick");
  assert.equal(accepted.summary.byParticipant[0]?.participantName, "Patrick");
});

test("legacy aliases deduplicate by chosen leaderboard name", () => {
  const a = row({ participantName: "Patrick Mariano" });
  const b = row({ key: "whatsapp:alias.csv:2", source: "whatsapp", participantName: "Patrick" });
  const result = reconcile({
    rows: [a, b],
    mappings: [],
    decisions: [
      { rowKey: a.key, action: "accept_legacy", leaderboardName: "Patrick" },
      { rowKey: b.key, action: "accept_legacy", leaderboardName: "Patrick" },
    ],
  });
  assert.deepEqual(result.rows.map((item) => item.status), ["new", "duplicate"]);
  assert.equal(result.summary.pointsToApply, 100);
});
test("the participant leaderboard contains only current enrollment fields", () => {
  const profiles = [
    { id: "active", name: "Perfil Ativo", productId: "jornada", email: "private@example.test", pointA: "private" },
    { id: "ended", name: "Perfil Encerrado", productId: "black", email: "private2@example.test", pointB: "private" },
  ];
  const activeEnrollment = {
    participantId: "active",
    productId: "circulo",
    ecosystemStart: "2026-01-01",
    ecosystemEnd: "2026-12-31",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const result = publicGameParticipants(profiles, [activeEnrollment], "2026-11-05");
  assert.deepEqual(result, [{ id: "active", name: "Perfil Ativo", productId: "circulo" }]);
});

test("once-per-round activity without a round key remains pending", () => {
  const candidate = row({ activity: "Desafio", roundKey: null });
  const result = reconcile({ rows: [candidate], oncePerRoundActivities: ["Desafio"] });
  assert.equal(result.rows[0]?.status, "pending");
  assert.equal(result.summary.pointsToApply, 0);
});

test("management can explicitly resolve a no-ledger conflict as one new row", () => {
  const official = row({ reference: "ref-1" });
  const whatsapp = row({ key: "whatsapp:sample.csv:2", source: "whatsapp", reference: "ref-1", date: "2026-11-06" });
  const result = reconcile({
    rows: [official, whatsapp],
    decisions: [{ rowKey: whatsapp.key, action: "accept_new" }],
  });
  assert.equal(result.rows.find((item) => item.key === whatsapp.key)?.status, "new");
  assert.equal(result.rows.find((item) => item.key === official.key)?.status, "conflict");
});

test("participants and mentors cannot access import or reconciliation routes", async () => {
  for (const role of ["participant", "mentor"] as Role[]) {
    const app = express();
    app.use(express.json());
    app.use((_req, res, next) => {
      res.locals.lume = {
        scope: "demo-fake",
        userId: "fictional-user",
        name: "Usuário de teste",
        role,
        demo: true,
        participantId: null,
        assignedIds: [],
      } satisfies Context;
      next();
    });
    app.use(importsRouter);
    const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
      if (error instanceof HttpError) res.status(error.status).json({ error: error.message });
      else res.status(500).json({ error: "unexpected" });
    };
    app.use(errorHandler);
    const server = app.listen(0, "127.0.0.1");
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("listening", resolve);
        server.once("error", reject);
      });
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Test server did not bind.");
      const base = `http://127.0.0.1:${address.port}`;
      const requests: Array<[string, RequestInit]> = [
        ["/game/imports", { method: "GET" }],
        ["/game/imports/fixture", { method: "GET" }],
        ["/game/imports/preview", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }],
        ["/game/imports/fixture/preview", { method: "PATCH", headers: { "content-type": "application/json" }, body: "{}" }],
        ["/game/imports/fixture/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }],
      ];
      for (const [path, init] of requests) {
        const response = await fetch(`${base}${path}`, init);
        assert.equal(response.status, 403, `${role} should be denied at ${path}`);
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  }
});
