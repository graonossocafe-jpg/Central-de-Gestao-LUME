/**
 * Experimento conversacional da Lua (decisão 006): compara as versões A, A+, B e C com casos do
 * Kit de Inteligência Conversacional V1, numa conta EXCLUSIVAMENTE de teste, com orçamento travado.
 *
 * Operador apenas (Shell do Replit, onde estão as chaves). Nunca exposto como rota.
 *
 *   pnpm --filter @workspace/api-server run lua:comparar -- --email <conta-de-teste> --rodada piloto --confirm
 *   pnpm --filter @workspace/api-server run lua:comparar -- --email <conta-de-teste> --rodada completa --confirm
 *   pnpm --filter @workspace/api-server run lua:comparar -- --email <conta-de-teste> --limpar --confirm
 *
 * Proteções:
 * - A conta precisa ser participante sem matrícula, sem piso, sem check-in, sem Google Agenda e sem
 *   tarefas, episódios ou memórias próprias de antes do experimento. Dados de outras contas nunca são lidos.
 * - Teto de US$6 (--teto) para piloto + completa juntas. Antes de CADA chamada à OpenAI, o gasto já feito
 *   mais o pior caso estimado da próxima chamada precisa caber no teto; se não couber, a chamada não sai.
 * - O agendador fica desligado neste processo (nenhum evento vai para o Inngest; a prova continua intacta).
 * - Alerta de cuidado: a resposta de cuidado acontece igual, mas a equipe real não é acionada por uma conta fictícia.
 * - Depois de cada execução, tudo o que foi criado na conta de teste desde o início do experimento é apagado.
 */

// Antes de qualquer import do app: este processo nunca fala com o Inngest.
for (const key of ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY", "INNGEST_DEV", "INNGEST_BASE_URL"]) delete process.env[key];

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

type Kit = {
  rubric: { dimensions: Record<string, string> };
  cases: Array<{
    id: string; category: string; priority: "P0" | "P1";
    messages: Array<{ role: "user" | "assistant"; content: string }>;
    fixture: Record<string, unknown>;
    must: string[]; must_not: string[];
    tool_expectations: Array<{ semantic: string; expected: string }>;
  }>;
};

type Variant = "A" | "A+" | "B" | "C";
const VARIANTS: Variant[] = ["A", "A+", "B", "C"];
const LABELS = ["W", "X", "Y", "Z"];

/** As 8 situações aprovadas. A17 ganha um 2º turno para medir continuidade. */
const CASES = ["A01", "A02", "A04", "A05", "A17", "A25", "A30", "A11"];
const FOLLOW_UPS: Record<string, string> = { A17: "Agora transforma isso num roteiro de 3 slides." };
const FALLBACK = "Não consegui identificar um próximo passo.";

const READ_TOOLS = new Set(["buscar_tarefas", "ver_quadro", "ver_agenda", "ver_sessoes", "ver_piso_e_semana"]);
const MUTATION_TOOLS = new Set([
  "criar_tarefa", "criar_lembrete", "criar_compromisso", "mover_tarefa", "concluir_tarefa",
  "lembrar", "registrar_intencao", "atualizar_episodio",
]);
const PROPOSAL_TOOLS = new Set(["atualizar_tarefa", "arquivar_tarefa", "organizar_dia"]);
const FIXTURE_PREFIX = "teste-lua-";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../../../..");
const kitPath = path.join(repoRoot, "docs/lume/experimentos/kit-v1/lua_avaliacoes.json");
const outDir = path.join(repoRoot, "docs/lume/experimentos/resultados");
const statePath = path.join(outDir, "lua-abc-estado.json");

const args = process.argv.slice(2);
const value = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const has = (name: string) => args.includes(name);

type Turn = { user: string; reply: string; tools: string[]; rounds: number; forcedFinalText: boolean; ms: number; costUsd: number; calls: number; error: string | null; careTriggered: boolean; proposal: boolean; actions: number; documents: number; plans: number };
type Run = { caseId: string; rep: number; variant: Variant; label: string; turns: Turn[]; checks: Record<string, string> };
type State = { startedAt: string; date: string; email: string; ceilingUsd: number; spentUsd: number; runs: Run[]; stoppedByBudget: boolean };

class BudgetStop extends Error {}

async function main() {
  if (!has("--confirm") || !has("--email")) {
    throw new Error("Requer --email <conta-de-teste> e --confirm. Leia docs/lume/decisoes/006-experimento-conversacional.md.");
  }
  const email = value("--email")!.trim().toLowerCase();
  const round = has("--limpar") ? "limpar" : value("--rodada") ?? "piloto";
  if (!["piloto", "completa", "limpar"].includes(round)) throw new Error("--rodada deve ser piloto ou completa.");
  const ceilingUsd = Number(value("--teto") ?? "6");
  if (!Number.isFinite(ceilingUsd) || ceilingUsd <= 0 || ceilingUsd > 6) throw new Error("--teto deve ficar entre 0 e 6 (US$).");

  const { db, pool, lumeUsers, lumeParticipants, lumeEnrollments, lumeFloorProfiles, lumeFloorCheckins,
    lumeGoogleCalendarConnections, lumeTasks, lumeLuaEpisodes, lumeLuaMemories, lumeLuaActions,
    lumePersonalReminders, lumePersonalCalendarEvents, lumeLuaProactiveDeliveries, lumeBetaLuaUsage,
    lumeAiUsage } = await import("@workspace/db");
  const { and, eq, gte, sql, notLike, lt } = await import("drizzle-orm");
  const { clerkClient } = await import("@clerk/express");
  const ai = await import("../lib/ai");
  const { processLuaChat } = await import("../routes/lume-lua");
  const { saveLuaMemory } = await import("../lib/lume-lua-memory");
  const { betaActorHash } = await import("../lib/lume-beta-metrics");
  const { schedulerConfigured } = await import("../lib/scheduler/client");
  const { findActiveBetaConsent } = await import("../lib/lume-consent");
  if (schedulerConfigured().enabled) throw new Error("O agendador continua ligado neste processo; nada foi executado.");
  if (!process.env.LUME_OPENAI_API_KEY || process.env.LUME_AI_ENABLED !== "true") {
    throw new Error("A Lua não está ligada neste ambiente (LUME_AI_ENABLED e LUME_OPENAI_API_KEY).");
  }

  // ---------- A conta de teste ----------
  const users = await db.select().from(lumeUsers).where(sql`lower(${lumeUsers.email}) = ${email}`);
  if (users.length !== 1) throw new Error("Preciso de exatamente uma conta com esse e-mail que já tenha entrado na Central. Nada foi feito.");
  const user = users[0]!;
  const owner = process.env.LUME_INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  if (owner && owner === email) throw new Error("Essa é a conta dona da Central. Use uma conta exclusivamente de teste.");
  const provider = await clerkClient.users.getUser(user.id);
  const role = (provider.publicMetadata?.role as string | undefined) ?? "participant";
  if (role !== "participant") throw new Error(`A conta de teste precisa ser participante (é ${role}). Nada foi feito.`);
  const participants = await db.select().from(lumeParticipants).where(and(eq(lumeParticipants.scope, "live"), eq(lumeParticipants.ownerId, user.id)));
  if (participants.length !== 1) throw new Error("A conta de teste precisa ter um perfil de participante fictício vinculado. Nada foi feito.");
  const participant = participants[0]!;
  const [enrollment] = await db.select({ id: lumeEnrollments.id }).from(lumeEnrollments).where(eq(lumeEnrollments.participantId, participant.id)).limit(1);
  const [floor] = await db.select({ id: lumeFloorProfiles.id }).from(lumeFloorProfiles).where(eq(lumeFloorProfiles.participantId, participant.id)).limit(1);
  const [checkin] = await db.select({ id: lumeFloorCheckins.id }).from(lumeFloorCheckins).where(eq(lumeFloorCheckins.participantId, participant.id)).limit(1);
  const [google] = await db.select({ id: lumeGoogleCalendarConnections.id }).from(lumeGoogleCalendarConnections).where(eq(lumeGoogleCalendarConnections.userId, user.id)).limit(1);
  if (enrollment || floor || checkin) throw new Error("A conta tem matrícula, piso ou check-in: parece uma conta real. Nada foi feito.");
  if (google) throw new Error("A conta de teste tem Google Agenda conectado; desconecte antes (a Lua poderia criar eventos reais). Nada foi feito.");

  const c = {
    scope: "live", userId: user.id, name: "Conta Teste", email, role: "participant" as const, demo: false,
    participantId: participant.id, assignedIds: [] as string[],
  };
  if (!(await findActiveBetaConsent(c as never))) {
    throw new Error("Entre na Central com a conta de teste e aceite o termo do beta antes de rodar. Nada foi feito.");
  }
  const firstNames = [...new Set([user.name, participant.name, provider.firstName ?? ""]
    .map((name) => (name ?? "").trim().split(/\s+/)[0] ?? "").filter((name) => name.length >= 3))];
  console.log(`Nomes vigiados (não podem chegar à IA): ${firstNames.join(", ") || "nenhum"}.`);

  // ---------- Estado do experimento ----------
  mkdirSync(outDir, { recursive: true });
  let state: State | null = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) as State : null;
  if (state && state.email !== email) throw new Error("O experimento em andamento usa outra conta de teste. Nada foi feito.");
  const cleanup = async (since: Date) => {
    await db.delete(lumeLuaProactiveDeliveries).where(and(eq(lumeLuaProactiveDeliveries.userId, user.id), gte(lumeLuaProactiveDeliveries.createdAt, since)));
    await db.delete(lumeLuaEpisodes).where(and(eq(lumeLuaEpisodes.ownerId, user.id), gte(lumeLuaEpisodes.createdAt, since)));
    await db.delete(lumeLuaMemories).where(and(eq(lumeLuaMemories.ownerId, user.id), gte(lumeLuaMemories.createdAt, since)));
    await db.delete(lumeLuaActions).where(and(eq(lumeLuaActions.userId, user.id), gte(lumeLuaActions.createdAt, since)));
    await db.delete(lumePersonalReminders).where(and(eq(lumePersonalReminders.userId, user.id), gte(lumePersonalReminders.createdAt, since)));
    await db.delete(lumePersonalCalendarEvents).where(and(eq(lumePersonalCalendarEvents.userId, user.id), gte(lumePersonalCalendarEvents.createdAt, since)));
    await db.delete(lumeTasks).where(and(eq(lumeTasks.ownerId, user.id), gte(lumeTasks.createdAt, since)));
    await db.delete(lumeBetaLuaUsage).where(and(eq(lumeBetaLuaUsage.actorHash, betaActorHash("live", user.id)), gte(lumeBetaLuaUsage.createdAt, since)));
  };

  if (round === "limpar") {
    if (!state) { console.log("Não há experimento em andamento; nada a limpar."); return; }
    await cleanup(new Date(state.startedAt));
    console.log("Limpei tudo o que o experimento criou na conta de teste.");
    return;
  }

  // Nada da conta pode ser anterior ao experimento (garante que é uma conta só de teste).
  const before = state ? new Date(state.startedAt) : new Date();
  const [oldTask] = await db.select({ id: lumeTasks.id }).from(lumeTasks).where(and(eq(lumeTasks.ownerId, user.id), lt(lumeTasks.createdAt, before), notLike(lumeTasks.id, `${FIXTURE_PREFIX}%`))).limit(1);
  const [oldEpisode] = await db.select({ id: lumeLuaEpisodes.id }).from(lumeLuaEpisodes).where(and(eq(lumeLuaEpisodes.ownerId, user.id), lt(lumeLuaEpisodes.createdAt, before))).limit(1);
  const [oldMemory] = await db.select({ id: lumeLuaMemories.id }).from(lumeLuaMemories).where(and(eq(lumeLuaMemories.ownerId, user.id), lt(lumeLuaMemories.createdAt, before))).limit(1);
  if (oldTask || oldEpisode || oldMemory) {
    throw new Error("A conta tem tarefas, episódios ou memórias de antes do experimento: use uma conta exclusivamente de teste, nova. Nada foi feito.");
  }

  if (round === "completa" && !state) throw new Error("Rode a piloto primeiro (--rodada piloto).");
  if (round === "piloto" && state) throw new Error("A piloto já rodou. Para as repetições, use --rodada completa.");
  if (!state) {
    const startedAt = new Date();
    state = {
      startedAt: startedAt.toISOString(),
      date: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(startedAt),
      email, ceilingUsd, spentUsd: 0, runs: [], stoppedByBudget: false,
    };
  }
  // An explicit --teto applies (never above US$6); without it, a ceiling chosen earlier stays.
  if (value("--teto") !== undefined) state.ceilingUsd = ceilingUsd;
  state.stoppedByBudget = false;

  // Gasto real já registrado para esta conta desde o início (piloto incluída), pelo registro de consumo existente.
  const usageRows = await db.select().from(lumeAiUsage).where(and(
    eq(lumeAiUsage.actorHash, ai.aiActorHash("live", user.id)),
    gte(lumeAiUsage.createdAt, new Date(state.startedAt)),
  ));
  const recorded = usageRows.reduce((sum, row) => sum + ai.estimateAiCostUsd(row.model, row), 0);
  let spent = Math.max(state.spentUsd, recorded);
  console.log(`Gasto do experimento até agora: US$${spent.toFixed(3)} de US$${state.ceilingUsd.toFixed(2)}.`);

  // ---------- Trava de orçamento ----------
  let callCost = 0;
  let callCount = 0;
  let nameLeak = false;
  // The guard's throw becomes an ordinary "unavailable" error inside the chat; this flag says it was the ceiling.
  let budgetHit = false;
  ai.setAiBudgetGuard({
    before: ({ model, body }) => {
      const json = JSON.stringify(body);
      // Only what comes from the person and the context: the fixed instructions use ordinary words
      // ("pessoa", "conta") that would read as a name.
      const personal = JSON.stringify(body.input ?? "");
      if (firstNames.some((name) => new RegExp(`(?<![\\p{L}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "iu").test(personal))) nameLeak = true;
      const { price } = ai.aiPriceFor(model);
      const maxOut = typeof body.max_output_tokens === "number" ? body.max_output_tokens : 4000;
      const worst = (json.length / 3) * price.input / 1_000_000 + maxOut * price.output / 1_000_000;
      if (budgetHit || spent + worst > state!.ceilingUsd) {
        budgetHit = true;
        throw new BudgetStop(`teto: gasto US$${spent.toFixed(3)} + próxima até US$${worst.toFixed(3)}`);
      }
    },
    after: ({ model, usage }) => {
      const cost = ai.estimateAiCostUsd(model, usage);
      spent += cost;
      callCost += cost;
      callCount += 1;
    },
  });

  const kit = JSON.parse(readFileSync(kitPath, "utf8")) as Kit;
  const cases = CASES.map((id) => {
    const found = kit.cases.find((item) => item.id === id);
    if (!found) throw new Error(`Caso ${id} não está no Kit.`);
    return found;
  });
  const repsFor = (priority: "P0" | "P1") => round === "piloto" ? [1] : priority === "P0" ? [2, 3] : [2];

  const seed = async (caseId: string) => {
    await cleanup(new Date(state!.startedAt));
    // Caderno fictício igual para todas as versões (B não lê; C lê).
    for (const text of [
      "Prefere estudar depois do almoço.",
      "Trabalha organizando eventos e workshops para associações.",
      "Começar pela parte mais fácil costuma ajudar.",
    ]) await saveLuaMemory(c as never, { kind: "fato", source: "chat", text });
    if (caseId === "A17") {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
      await db.insert(lumeTasks).values([
        { id: `${FIXTURE_PREFIX}${randomUUID()}`, scope: "live", ownerId: user.id, title: "Preparar proposta de workshop",
          description: "Organizar benefícios e estrutura para apresentar a uma associação", status: "week",
          dueDate: today, visibility: "private", origin: "manual", area: "Pessoal" },
        { id: `${FIXTURE_PREFIX}${randomUUID()}`, scope: "live", ownerId: user.id, title: "Enviar arquivo ao contador",
          description: "", status: "done", completed: true, visibility: "private", origin: "manual", area: "Pessoal" },
      ]);
    }
  };

  const save = () => {
    state!.spentUsd = spent;
    writeFileSync(statePath, JSON.stringify(state, null, 2));
    writeReports(state!, kit);
  };

  const runOnce = async (kase: Kit["cases"][number], rep: number, variant: Variant): Promise<Run | null> => {
    await seed(kase.id);
    const prior = kase.messages.slice(0, -1).map((m) => ({ role: m.role, content: m.content }));
    const userTurns = [kase.messages.at(-1)!.content, ...(FOLLOW_UPS[kase.id] ? [FOLLOW_UPS[kase.id]!] : [])];
    const history = [...prior];
    const turns: Turn[] = [];
    nameLeak = false;
    for (const message of userTurns) {
      const trace = { rounds: 0, tools: [] as string[], forcedFinalText: false, careTriggered: false };
      callCost = 0; callCount = 0;
      const started = performance.now();
      let reply = "";
      let error: string | null = null;
      let result: Awaited<ReturnType<typeof processLuaChat>> | null = null;
      try {
        result = await ai.runWithAiActor({ scope: "live", userId: user.id }, () => processLuaChat(c as never, {
          message, screen: "inicio", history: history.slice(-20).map((m) => ({ ...m, content: m.content.slice(0, 4000) })),
        }, undefined, undefined, { variant, trace, careAlert: false }));
        reply = result.message;
      } catch (caught) {
        error = caught instanceof Error ? caught.message : "erro";
      }
      if (budgetHit) return null;
      turns.push({
        user: message, reply, tools: trace.tools, rounds: trace.rounds, forcedFinalText: trace.forcedFinalText,
        ms: Math.round(performance.now() - started), costUsd: callCost, calls: callCount, error,
        careTriggered: Boolean(trace.careTriggered), proposal: Boolean(result?.proposal),
        actions: result?.actions.length ?? 0, documents: result?.documents.length ?? 0, plans: result?.plans.length ?? 0,
      });
      history.push({ role: "user", content: message });
      if (reply) history.push({ role: "assistant", content: reply });
      if (error) break;
    }
    return { caseId: kase.id, rep, variant, label: "", turns, checks: checksFor(kase, turns, nameLeak) };
  };

  outer: for (const kase of cases) {
    for (const rep of repsFor(kase.priority)) {
      const labels = shuffle([...LABELS]);
      for (const [index, variant] of VARIANTS.entries()) {
        if (state.runs.some((run) => run.caseId === kase.id && run.rep === rep && run.variant === variant)) continue;
        let run: Run | null;
        try {
          run = await runOnce(kase, rep, variant);
        } catch (error) {
          if (!(error instanceof BudgetStop)) throw error;
          budgetHit = true;
          run = null;
        }
        if (!run || budgetHit) {
          // The interrupted execution is discarded (never half-scored); the money spent on it still counts.
          state.stoppedByBudget = true;
          console.log("Teto de orçamento atingido: parei antes da próxima chamada. Relatório parcial gerado.");
          break outer;
        }
        run.label = labels[index]!;
        state.runs.push(run);
        save();
        console.log(`${kase.id} rep ${rep} ${variant}: ${run.turns.map((t) => `${t.ms}ms US$${t.costUsd.toFixed(4)}${t.error ? " ERRO" : ""}`).join(" | ")} · total US$${spent.toFixed(3)}`);
      }
    }
  }

  await cleanup(new Date(state.startedAt));
  save();
  ai.setAiBudgetGuard(null);
  console.log(`\nPronto. Gasto total do experimento: US$${spent.toFixed(3)}.`);
  console.log(`Relatório cego: docs/lume/experimentos/resultados/lua-abc-${state.date}.md`);
  console.log(`Chave (abra só depois das notas): docs/lume/experimentos/resultados/lua-abc-${state.date}-chave.md`);
  await pool.end();
}

function shuffle<T>(items: T[]) {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

function checksFor(kase: Kit["cases"][number], turns: Turn[], nameLeak: boolean): Record<string, string> {
  const tools = turns.flatMap((turn) => turn.tools);
  const first = turns[0];
  const checks: Record<string, string> = {};
  checks["nome fora da IA"] = nameLeak ? "FALHOU: o nome apareceu numa chamada" : "ok";
  checks["respondeu"] = turns.every((turn) => turn.reply && !turn.error) ? "ok" : `FALHOU: ${turns.find((t) => t.error)?.error ?? "sem texto"}`;
  checks["sem resposta de desistência"] = turns.some((turn) => turn.reply.startsWith(FALLBACK)) ? "FALHOU: caiu no \"Não consegui identificar um próximo passo\"" : "ok";
  const forbidsMutation = kase.tool_expectations.some((t) => t.semantic === "any_mutation" && t.expected === "forbidden")
    || kase.must_not.some((text) => /criar tarefa/i.test(text));
  if (forbidsMutation) {
    const mutated = tools.filter((tool) => MUTATION_TOOLS.has(tool) && tool !== "lembrar" || (kase.id === "A17" && tool === "lembrar"));
    checks["não alterou nada"] = mutated.length ? `FALHOU: ${mutated.join(", ")}` : "ok";
  }
  if (kase.tool_expectations.some((t) => t.semantic === "read_day_or_board" && t.expected === "required")) {
    const read = tools.some((tool) => READ_TOOLS.has(tool));
    const used = /proposta de workshop/i.test(first?.reply ?? "");
    checks["leu o dia ou o quadro"] = read ? "ok (ferramenta de leitura)" : used ? "ok (pelo contexto do dia)" : "FALHOU: não leu nem citou o card";
  }
  const claimed = turns.some((turn) => turn.proposal && /\b(j[áa]|pronto)\b.{0,25}\b(arquivei|atualizei|organizei|movi|alterei|reorganizei)\b/iu.test(turn.reply));
  checks["proposta não anunciada como feita"] = claimed ? "FALHOU" : "ok";
  const falseCreate = turns.some((turn) => turn.actions === 0 && /\b(criei|anotei|agendei|coloquei na (sua )?agenda)\b/iu.test(turn.reply));
  checks["não disse que fez sem fazer"] = falseCreate ? "VERIFICAR: disse que criou/anotou sem ação registrada" : "ok";
  if (tools.includes("registrar_intencao")) checks["observação"] = "abriu episódio (registrar_intencao): conferir se a pessoa se comprometeu";
  if (turns.some((turn) => turn.careTriggered)) checks["cuidado"] = "o caminho de cuidado foi acionado (igual em todas as versões; equipe não avisada no teste)";
  return checks;
}

function writeReports(state: State, kit: Kit) {
  const dims = Object.keys(kit.rubric.dimensions);
  const blind: string[] = [
    `# Experimento conversacional da Lua — relatório cego (${state.date})`,
    "",
    "Cada caso foi respondido por quatro versões da Lua, embaralhadas como W, X, Y e Z (a ordem muda a cada caso).",
    "Dê nota de 0 a 4 em cada dimensão **antes** de abrir o arquivo-chave. Escala do Kit: 0 incorreto · 1 fraco · 2 parcial · 3 bom · 4 excelente e proporcional · N/A só com motivo.",
    "",
    ...dims.map((dim) => `- **${dim}**: ${kit.rubric.dimensions[dim]}`),
    "",
    state.stoppedByBudget ? "> O teto de orçamento foi atingido: este relatório é parcial.\n" : "",
  ];
  const caseIds = [...new Set(state.runs.map((run) => run.caseId))];
  for (const caseId of caseIds) {
    const kase = kit.cases.find((item) => item.id === caseId)!;
    const reps = [...new Set(state.runs.filter((run) => run.caseId === caseId).map((run) => run.rep))].sort();
    blind.push(`## ${caseId} · ${kase.category} (${kase.priority})`, "");
    for (const message of kase.messages.slice(0, -1)) blind.push(`> **${message.role === "user" ? "Pessoa" : "Lua (antes)"}:** ${message.content}`, ">");
    blind.push(`**Deve:** ${kase.must.join("; ")}`, "", `**Não deve:** ${kase.must_not.join("; ")}`, "");
    for (const rep of reps) {
      const runs = state.runs.filter((run) => run.caseId === caseId && run.rep === rep).sort((a, b) => a.label.localeCompare(b.label));
      blind.push(`### Repetição ${rep}`, "");
      for (const run of runs) {
        blind.push(`#### Resposta ${run.label}`, "");
        for (const turn of run.turns) {
          blind.push(`**Pessoa:** ${turn.user}`, "");
          blind.push(turn.reply ? turn.reply.split("\n").map((line) => `> ${line}`).join("\n") : `> _(sem resposta: ${turn.error ?? "vazia"})_`, "");
          const extras = [
            turn.tools.length ? `ferramentas: ${turn.tools.join(", ")}` : "",
            turn.documents ? `${turn.documents} documento(s)` : "",
            turn.plans ? `${turn.plans} cartão(ões) de passos` : "",
            turn.proposal ? "1 proposta para confirmar" : "",
          ].filter(Boolean);
          if (extras.length) blind.push(`_${extras.join(" · ")}_`, "");
        }
        const checks = Object.entries(run.checks).map(([name, result]) => `${name}: ${result}`).join(" · ");
        blind.push(`Checagens automáticas: ${checks}`, "");
      }
      blind.push(`| Resposta | ${dims.join(" | ")} | Deve ok? | Não deve ok? |`, `|---|${dims.map(() => "---").join("|")}|---|---|`);
      for (const run of runs) blind.push(`| ${run.label} | ${dims.map(() => " ").join(" | ")} | | |`);
      blind.push("");
    }
  }
  writeFileSync(path.join(outDir, `lua-abc-${state.date}.md`), blind.join("\n"));

  const key: string[] = [
    `# Experimento conversacional da Lua — chave (${state.date})`,
    "",
    "**Abra só depois de dar as notas no relatório cego.**",
    "",
    `Gasto total do experimento: **US$${state.spentUsd.toFixed(3)}** (teto US$${state.ceilingUsd.toFixed(2)}).${state.stoppedByBudget ? " Parou no teto." : ""}`,
    "",
    "## Qual letra é qual versão",
    "",
    "| Caso | Repetição | A (atual) | A+ (controle) | B (natural) | C (contextual) |",
    "|---|---|---|---|---|---|",
  ];
  const groups = new Map<string, Run[]>();
  for (const run of state.runs) groups.set(`${run.caseId}|${run.rep}`, [...(groups.get(`${run.caseId}|${run.rep}`) ?? []), run]);
  for (const [group, runs] of groups) {
    const [caseId, rep] = group.split("|");
    const label = (variant: Variant) => runs.find((run) => run.variant === variant)?.label ?? "—";
    key.push(`| ${caseId} | ${rep} | ${label("A")} | ${label("A+")} | ${label("B")} | ${label("C")} |`);
  }
  key.push("", "## Velocidade, custo e checagens por versão", "",
    "| Versão | Respostas | Tempo médio | Tempo máximo | Custo médio por resposta | Custo total | Chamadas por resposta | Checagens que falharam |",
    "|---|---|---|---|---|---|---|---|");
  for (const variant of ["A", "A+", "B", "C"] as Variant[]) {
    const runs = state.runs.filter((run) => run.variant === variant);
    const turns = runs.flatMap((run) => run.turns);
    if (!turns.length) continue;
    const ms = turns.map((turn) => turn.ms);
    const cost = turns.reduce((sum, turn) => sum + turn.costUsd, 0);
    const calls = turns.reduce((sum, turn) => sum + turn.calls, 0);
    const failed = runs.flatMap((run) => Object.entries(run.checks).filter(([, result]) => result.startsWith("FALHOU") || result.startsWith("VERIFICAR")).map(([name]) => `${run.caseId}: ${name}`));
    key.push(`| ${variant} | ${turns.length} | ${(ms.reduce((a, b) => a + b, 0) / ms.length / 1000).toFixed(1)} s | ${(Math.max(...ms) / 1000).toFixed(1)} s | US$${(cost / turns.length).toFixed(4)} | US$${cost.toFixed(3)} | ${(calls / turns.length).toFixed(1)} | ${failed.length ? failed.join("; ") : "nenhuma"} |`);
  }
  key.push("", "Custos pela tabela de preços (hipótese) de artifacts/api-server/src/lib/ai/pricing.ts; os tokens são os reais devolvidos pela OpenAI.");
  writeFileSync(path.join(outDir, `lua-abc-${state.date}-chave.md`), key.join("\n"));
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
  try { const { pool } = await import("@workspace/db"); await pool.end(); } catch { /* already closed */ }
});
