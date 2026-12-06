import { randomUUID } from "node:crypto";
import { db, lumeSettings, lumeProducts, lumeParticipants, lumeEnrollments, lumeMeetings, lumeTasks, lumeActivity, lumeContacts, lumeBoards } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import { catalog, addCalendarMonths, businessDate } from "./lume-catalog";
import { backfillTasksIntoDefaultBoard, ensureDefaultBoard, ensureDefaultBoardLabels } from "./lume-board-data";

// Every sandbox gets different IDs and database-scoped records.
// There is no demo account that can authenticate into the live workspace.
export async function ensureWorkspace(scope: string, demo: boolean, includeDefaultBoards = true) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${scope}))`);
    const [settings] = await tx.select().from(lumeSettings).where(eq(lumeSettings.scope, scope));
    if (settings) {
      if (includeDefaultBoards && settings.boardSchemaVersion < 1) {
        const defaults = await ensureDefaultBoard(tx, scope);
        await backfillTasksIntoDefaultBoard(tx, scope, defaults.board.id, defaults.sections);
        await tx.update(lumeSettings).set({ boardSchemaVersion: 1 }).where(eq(lumeSettings.scope, scope));
      }
      if (!includeDefaultBoards) return;
      if (settings.boardSchemaVersion < 2) {
        const existingBoards = await tx.select({ id: lumeBoards.id }).from(lumeBoards).where(eq(lumeBoards.scope, scope));
        for (const board of existingBoards) await ensureDefaultBoardLabels(tx, scope, board.id);
        await tx.update(lumeSettings).set({ boardSchemaVersion: 2 }).where(eq(lumeSettings.scope, scope));
      }
      if (settings.boardSchemaVersion < 3) {
        const existingBoards = await tx.select({ id: lumeBoards.id }).from(lumeBoards).where(eq(lumeBoards.scope, scope));
        for (const board of existingBoards) await ensureDefaultBoardLabels(tx, scope, board.id);
        await tx.update(lumeSettings).set({ boardSchemaVersion: 3 }).where(eq(lumeSettings.scope, scope));
      }
      return;
    }
    await tx.insert(lumeSettings).values({ scope });
    await tx.insert(lumeProducts).values(catalog.map((p) => ({ id: randomUUID(), scope, productKey: p.id, description: p.description })));
    if (!includeDefaultBoards && !demo) return;
    const defaults = await ensureDefaultBoard(tx, scope);
    if (!demo) {
      await tx.update(lumeSettings).set({ boardSchemaVersion: 3 }).where(eq(lumeSettings.scope, scope));
      return;
    }
    const day = businessDate();
    const shifted = (delta: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + delta); return d.toISOString().slice(0, 10); };
    const ownerId = `demo-user:${scope.slice(5)}`;
    const seeds = [
      { name: "Marina Costa", productId: "circulo", goal: "Construir uma rotina possível e retomar meus projetos.", mentor: "Vitor Evangelista", color: "#B198D2", progress: 80, active: true },
      { name: "Rafael Almeida", productId: "black", goal: "Estruturar a oferta e a entrega do meu negócio.", mentor: "Vitor Evangelista", color: "#C4A36B", progress: 100, active: true },
      { name: "Beatriz Santos", productId: "jornada", goal: "Organizar prioridades da semana e sustentar os rituais.", mentor: "A definir", color: "#7DAD9B", progress: 60, active: true },
      { name: "Lucas Oliveira", productId: "circulo", goal: "Definir meu próximo passo profissional.", mentor: "Vitor Evangelista", color: "#7C9ABF", progress: 40, active: false },
      { name: "Camila Ribeiro", productId: "black", goal: "Desenhar uma metodologia para meu serviço.", mentor: "Vitor Evangelista", color: "#D18A75", progress: 20, active: false },
    ];
    const people: { id: string; name: string; enrollmentId: string | null }[] = [];
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i]!;
      const id = randomUUID(); const enrollmentId = s.active ? randomUUID() : null;
      const product = catalog.find((p) => p.id === s.productId)!;
      await tx.insert(lumeParticipants).values({ id, scope, name: s.name, email: `pessoa${i + 1}@exemplo.invalid`, productId: s.productId, status: s.active ? "active" : "pending", goal: s.goal, mentor: s.mentor, color: s.color, onboardingProgress: s.progress });
      if (enrollmentId) await tx.insert(lumeEnrollments).values({
        id: enrollmentId, scope, participantId: id, productId: product.id, productName: product.name, productVersion: 1, snapshot: product,
        mode: "initial", ecosystemStart: shifted(-30), ecosystemEnd: addCalendarMonths(shifted(-30), 15),
        programStart: product.individualSessions ? shifted(-30) : null,
        programEnd: product.id === "circulo" ? shifted(54) : product.id === "black" ? addCalendarMonths(shifted(-30), 12) : null,
        sessionsTotal: product.individualSessions, extraOnboarding: product.extraOnboarding,
        contractReference: "DEMONSTRAÇÃO — contrato fictício", reason: "Exemplo isolado para explorar a central.", requestId: `seed-enrollment-${id}`, authorId: ownerId,
      });
      people.push({ id, name: s.name, enrollmentId });
    }
    const tasks = [
      { title: "Conferir pacote e vigência de Lucas", area: "Entrada e acessos", participantIndex: 3, priority: "high", status: "week", delta: 0 },
      { title: "Preparar encontro com Marina", area: "Operação das mentorias", participantIndex: 0, priority: "high", status: "progress", delta: 0 },
      { title: "Confirmar dados do kit de Camila", area: "Kits e entregas", participantIndex: 4, priority: "medium", status: "week", delta: 1 },
      { title: "Revisar próximos passos do negócio", area: "Acompanhamento", participantIndex: 1, priority: "medium", status: "week", delta: 1 },
      { title: "Revisar a sequência de boas-vindas", area: "Comunidade", participantIndex: -1, priority: "low", status: "later", delta: 4 },
      { title: "Registrar retorno combinado com Beatriz", area: "Acompanhamento", participantIndex: 2, priority: "high", status: "progress", delta: -1 },
    ];
    for (const t of tasks) await tx.insert(lumeTasks).values({
      id: randomUUID(),
      scope,
      ownerId,
      boardId: defaults.board.id,
      sectionId: defaults.sections.find((section) => section.status === t.status)?.id ?? defaults.sections[0]?.id,
      title: t.title,
      description: "Registro fictício do ambiente de demonstração.",
      participantId: people[t.participantIndex]?.id ?? null,
      priority: t.priority,
      status: t.status,
      area: t.area,
      dueDate: shifted(t.delta),
      plannedDate: shifted(t.delta),
      assignee: "Gean",
      visibility: "team",
    });
    for (let i = 0; i < 3; i++) {
      const p = people[i]!;
      await tx.insert(lumeMeetings).values({ id: randomUUID(), scope, participantId: p.id, enrollmentId: p.enrollmentId, title: i === 0 ? "Encontro individual · Marina" : i === 1 ? "Mentoria de negócio · Rafael" : "Encontro da Jornada · Beatriz", type: i === 2 ? "group" : "individual", startsAt: new Date(`${shifted(i === 2 ? 1 : 0)}T${i === 0 ? "13" : i === 1 ? "17" : "22"}:00:00Z`), duration: 60, mentor: "Vitor Evangelista", requestId: `seed-meeting-${p.id}` });
    }
    await tx.insert(lumeContacts).values({ id: randomUUID(), scope, participantId: people[0]!.id, type: "completed_call", summary: "Exemplo: próximos passos alinhados para o encontro.", author: "Gean" });
    await tx.insert(lumeActivity).values([
      { id: randomUUID(), scope, ownerId, participantId: people[3]!.id, title: "Entrada aguardando conferência", description: "Lucas informou o Círculo dos Iluminados.", kind: "participant", author: "Gean" },
      { id: randomUUID(), scope, ownerId, participantId: people[0]!.id, title: "Contato concluído", description: "Próximos passos do encontro alinhados.", kind: "contact", author: "Gean" },
      { id: randomUUID(), scope, ownerId, participantId: people[1]!.id, title: "Encontro registrado na central", description: "Mentoria empresarial de Rafael.", kind: "meeting", author: "Gean" },
    ]);
    await tx.update(lumeSettings).set({ boardSchemaVersion: 3 }).where(eq(lumeSettings.scope, scope));
  });
}
