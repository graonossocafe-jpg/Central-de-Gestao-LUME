import { Router } from "express";
import { clerkClient } from "@clerk/express";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import {
  db,
  lumeBoardGuestUsers as guestUsers,
  lumeBoardInvitations as invitations,
  lumeBoardMemberships as memberships,
  lumeBoardRooms as rooms,
  lumeBoards as boards,
  lumeBoardLabels as labels,
  lumeUsers as users,
  lumeTaskAssignees as taskAssignees,
  lumeTasks as tasks,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, type Context } from "../lib/lume-context";
import { id } from "../lib/lume-data";
import { canManageRoom, canViewBoard, canViewRoom } from "../lib/lume-board-access";

const router = Router();
export const BOARD_LABEL_COLORS = [
  "#E8641E", "#F4A261", "#F2C14E", "#E76F51", "#D1495B",
  "#9B5DE5", "#5A67D8", "#2A9D8F", "#4D908E", "#6B7280",
] as const;
const INVITE_DAYS = 7;

type Resource = { roomId: string | null; boardId: string | null; room: typeof rooms.$inferSelect; board?: typeof boards.$inferSelect };

async function findRoom(c: Context, roomId: string, manage = false): Promise<Resource> {
  const [room] = await db.select().from(rooms).where(and(eq(rooms.scope, c.scope), eq(rooms.id, roomId)));
  if (!room || !(manage ? canManageRoom(c, room) : canViewRoom(c, room))) throw new HttpError(404, "Sala não encontrada ou sem acesso.");
  return { roomId, boardId: null, room };
}

async function findBoard(c: Context, boardId: string, manage = false): Promise<Resource> {
  const [found] = await db.select({ board: boards, room: rooms }).from(boards)
    .innerJoin(rooms, and(eq(rooms.scope, c.scope), eq(rooms.id, boards.roomId)))
    .where(and(eq(boards.scope, c.scope), eq(boards.id, boardId)));
  if (!found || (manage ? !canManageRoom(c, found.room) : !canViewBoard(c, found.room, found.board.id))) {
    throw new HttpError(404, "Quadro não encontrado ou sem acesso.");
  }
  return { roomId: null, boardId, room: found.room, board: found.board };
}

async function resourceFor(c: Context, kind: "room" | "board", resourceId: string, manage = false) {
  return kind === "room" ? findRoom(c, resourceId, manage) : findBoard(c, resourceId, manage);
}

function invitationStatus(row: typeof invitations.$inferSelect) {
  if (row.acceptedAt) return "accepted" as const;
  if (row.revokedAt) return "revoked" as const;
  if (row.expiresAt.getTime() <= Date.now()) return "expired" as const;
  return "pending" as const;
}

async function membersResponse(c: Context, resource: Resource) {
  const manager = canManageRoom(c, resource.room);
  const canCreateInviteCodes = !c.demo && (c.workspaceRole === "owner" || c.workspaceRole === "admin");
  const canManageMembers = canCreateInviteCodes || (c.demo && c.role === "admin");
  const conditions = resource.boardId
    ? or(
      eq(memberships.boardId, resource.boardId),
      eq(memberships.roomId, resource.board!.roomId),
    )
    : eq(memberships.roomId, resource.roomId!);
  const rows = await db.select().from(memberships)
    .where(and(eq(memberships.scope, c.scope), conditions))
    .orderBy(asc(memberships.createdAt));
  const userIds = [...new Set([...rows.map((row) => row.userId), resource.room.ownerId])];
  const userRows = userIds.length ? await db.select().from(users).where(inArray(users.id, userIds)) : [];
  const memberList = rows.map((row) => ({
    userId: row.userId,
    name: userRows.find((user) => user.id === row.userId)?.name ?? "Colaborador",
    nickname: userRows.find((user) => user.id === row.userId)?.nickname?.trim() || null,
    source: row.boardId ? "board" : "room",
    memberType: row.memberType,
    isOwner: row.userId === resource.room.ownerId,
    addedAt: row.createdAt.toISOString(),
  }));
  const ownerAccount = userRows.find((user) => user.id === resource.room.ownerId);
  if (ownerAccount && !memberList.some((member) => member.userId === resource.room.ownerId)) {
    memberList.unshift({
      userId: resource.room.ownerId,
      name: ownerAccount.name,
      nickname: ownerAccount.nickname?.trim() || null,
      source: "room",
      memberType: "member",
      isOwner: true,
      addedAt: resource.room.createdAt.toISOString(),
    });
  }
  const pendingRows = manager
    ? await db.select().from(invitations).where(and(
      eq(invitations.scope, c.scope),
      resource.boardId
        ? or(eq(invitations.boardId, resource.boardId), eq(invitations.roomId, resource.board!.roomId))
        : eq(invitations.roomId, resource.roomId!),
    )).orderBy(asc(invitations.createdAt))
    : [];
  const availableUsers = manager ? await db.select().from(users).orderBy(asc(users.name)) : [];
  const currentIds = new Set(userIds);
  return V.ListBoardMembersResponse.parse({
    resourceId: resource.boardId ?? resource.roomId,
    canManage: manager,
    canManageMembers,
    canCreateInviteCodes,
    ownerOnlyAssignees: resource.room.isPersonal,
    members: memberList,
    invitations: pendingRows.map((row) => ({
      id: row.id,
      email: row.email,
      status: invitationStatus(row),
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    })),
    availableMembers: availableUsers.filter((user) => !currentIds.has(user.id)).map(({ id: userId, name, nickname }) => ({ userId, name, nickname: nickname?.trim() || null })),
  });
}

function labelDto(row: typeof labels.$inferSelect) {
  return {
    id: row.id,
    boardId: row.boardId,
    name: row.name,
    color: row.color,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

async function createInvitation(c: Context, resource: Resource, emailAddress: string) {
  if (c.demo) throw new HttpError(403, "O modo de demonstração não envia convites reais.");
  if (c.workspaceRole !== "owner" && c.workspaceRole !== "admin") {
    throw new HttpError(403, "Somente a pessoa proprietária e os administradores podem enviar convites.");
  }
  const email = emailAddress.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Informe um e-mail válido.");
  if (email === c.email) throw new HttpError(400, "Você já tem acesso a este espaço.");
  const now = new Date();
  const prior = await db.select().from(invitations).where(and(
    eq(invitations.scope, c.scope),
    eq(invitations.email, email),
    resource.boardId ? eq(invitations.boardId, resource.boardId) : eq(invitations.roomId, resource.roomId!),
    isNull(invitations.acceptedAt),
    isNull(invitations.revokedAt),
  ));
  if (prior.some((row) => row.expiresAt > now)) throw new HttpError(409, "Já existe um convite pendente para este e-mail.");
  const inviteId = id();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86400000);
  await db.insert(invitations).values({
    id: inviteId, scope: c.scope, email,
    roomId: resource.roomId, boardId: resource.boardId,
    invitedBy: c.userId, expiresAt,
  });
  try {
    const clerkInvite = await clerkClient.invitations.createInvitation({
      emailAddress: email,
      expiresInDays: INVITE_DAYS,
      ignoreExisting: true,
      notify: true,
      redirectUrl: `/app/quadro?convite=${encodeURIComponent(inviteId)}`,
    });
    await db.update(invitations).set({ clerkInvitationId: clerkInvite.id }).where(and(eq(invitations.scope, c.scope), eq(invitations.id, inviteId)));
  } catch {
    await db.update(invitations).set({ revokedAt: new Date() }).where(and(eq(invitations.scope, c.scope), eq(invitations.id, inviteId)));
    throw new HttpError(502, "O convite não foi enviado. Confira a configuração de e-mail do login e tente novamente.");
  }
  const [row] = await db.select().from(invitations).where(and(eq(invitations.scope, c.scope), eq(invitations.id, inviteId)));
  return { id: row!.id, email: row!.email, status: "pending" as const, expiresAt: row!.expiresAt.toISOString(), createdAt: row!.createdAt.toISOString() };
}

async function resendInvitation(c: Context, inviteId: string) {
  if (c.demo || (c.workspaceRole !== "owner" && c.workspaceRole !== "admin")) {
    throw new HttpError(403, "Somente a pessoa proprietária e os administradores podem reenviar convites.");
  }
  const [before] = await db.select().from(invitations).where(and(eq(invitations.scope, c.scope), eq(invitations.id, inviteId)));
  if (!before || before.acceptedAt) throw new HttpError(404, "Convite não encontrado ou já aceito.");
  const resource = before.roomId
    ? await findRoom(c, before.roomId, true)
    : before.boardId ? await findBoard(c, before.boardId, true) : null;
  if (!resource) throw new HttpError(404, "Convite não encontrado.");
  if (before.clerkInvitationId) {
    await clerkClient.invitations.revokeInvitation(before.clerkInvitationId).catch(() => undefined);
  }
  await db.update(invitations).set({ revokedAt: new Date() })
    .where(and(eq(invitations.scope, c.scope), eq(invitations.id, inviteId), isNull(invitations.acceptedAt)));
  return createInvitation(c, resource, before.email);
}

for (const kind of ["room", "board"] as const) {
  const base = kind === "room" ? "/board-rooms/:id" : "/boards/:id";
  router.get(`${base}/members`, async (req, res) => {
    const c = context(res);
    const resource = await resourceFor(c, kind, req.params.id!);
    res.json(await membersResponse(c, resource));
  });
  router.post(`${base}/members`, async (req, res) => {
    const c = context(res);
    if (!(c.demo && c.role === "admin") && c.workspaceRole !== "owner" && c.workspaceRole !== "admin") {
      throw new HttpError(403, "Somente a pessoa proprietária e os administradores podem alterar acessos.");
    }
    const resource = await resourceFor(c, kind, req.params.id!, true);
    const data = V.AddBoardMemberBody.parse(req.body);
    const [user] = await db.select().from(users).where(eq(users.id, data.userId));
    if (!user) throw new HttpError(404, "Conta não encontrada entre os colaboradores do LUME.");
    await db.insert(memberships).values({
      id: id(), scope: c.scope, userId: user.id, roomId: resource.roomId, boardId: resource.boardId,
      memberType: "member", addedBy: c.userId,
    });
    res.status(201).json(await membersResponse(c, resource));
  });
  router.patch(`${base}/members/:userId`, async (req, res) => {
    const c = context(res);
    if (!(c.demo && c.role === "admin") && c.workspaceRole !== "owner" && c.workspaceRole !== "admin") {
      throw new HttpError(403, "Somente a pessoa proprietária e os administradores podem alterar acessos.");
    }
    const resource = await resourceFor(c, kind, req.params.id!, true);
    const data = kind === "room"
      ? V.UpdateRoomMemberNicknameBody.parse(req.body)
      : V.UpdateBoardMemberNicknameBody.parse(req.body);
    const memberState = await membersResponse(c, resource);
    if (!memberState.members.some((member) => member.userId === req.params.userId)) {
      throw new HttpError(404, "Pessoa sem acesso a este espaço.");
    }
    const nickname = data.nickname.trim();
    const [updated] = await db.update(users).set({ nickname: nickname || null })
      .where(eq(users.id, req.params.userId!)).returning({ id: users.id });
    if (!updated) throw new HttpError(404, "Conta não encontrada.");
    res.json(await membersResponse(c, resource));
  });
  router.delete(`${base}/members/:userId`, async (req, res) => {
    const c = context(res);
    if (!(c.demo && c.role === "admin") && c.workspaceRole !== "owner" && c.workspaceRole !== "admin") {
      throw new HttpError(403, "Somente a pessoa proprietária e os administradores podem alterar acessos.");
    }
    const resource = await resourceFor(c, kind, req.params.id!, true);
    const target = kind === "room"
      ? and(eq(memberships.scope, c.scope), eq(memberships.roomId, resource.roomId!), eq(memberships.userId, req.params.userId!))
      : and(eq(memberships.scope, c.scope), eq(memberships.boardId, resource.boardId!), eq(memberships.userId, req.params.userId!));
    await db.transaction(async (tx) => {
      const deleted = await tx.delete(memberships).where(target).returning({ id: memberships.id });
      if (!deleted.length) throw new HttpError(404, "Acesso direto não encontrado. A pessoa pode ter acesso herdado da sala.");
      const boardRows = kind === "room"
        ? await tx.select({ id: boards.id }).from(boards).where(and(eq(boards.scope, c.scope), eq(boards.roomId, resource.roomId!)))
        : [{ id: resource.boardId! }];
      for (const board of boardRows) {
        const [stillAllowed] = await tx.select({ id: memberships.id }).from(memberships).where(and(
          eq(memberships.scope, c.scope),
          eq(memberships.userId, req.params.userId!),
          or(eq(memberships.boardId, board.id), eq(memberships.roomId, kind === "room" ? resource.roomId! : resource.room.id)),
        )).limit(1);
        if (stillAllowed) continue;
        const taskRows = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.scope, c.scope), eq(tasks.boardId, board.id)));
        if (taskRows.length) await tx.delete(taskAssignees).where(and(
          eq(taskAssignees.scope, c.scope),
          eq(taskAssignees.userId, req.params.userId!),
          inArray(taskAssignees.taskId, taskRows.map((task) => task.id)),
        ));
      }
    });
    res.sendStatus(204);
  });
  router.post(`${base}/invitations`, async (req, res) => {
    const c = context(res);
    const resource = await resourceFor(c, kind, req.params.id!, true);
    const data = kind === "room" ? V.InviteToRoomBody.parse(req.body) : V.InviteToBoardBody.parse(req.body);
    const invite = await createInvitation(c, resource, data.email);
    res.status(201).json(kind === "room" ? V.InviteToRoomResponse.parse(invite) : V.InviteToBoardResponse.parse(invite));
  });
}

router.post("/board-invitations/:id/accept", async (req, res) => {
  const c = context(res);
  const { id: inviteId } = V.AcceptBoardInvitationParams.parse(req.params);
  if (!c.email) throw new HttpError(403, "Entre com o e-mail que recebeu este convite.");
  const accepted = await db.transaction(async (tx) => {
    const [invite] = await tx.select().from(invitations).where(and(eq(invitations.scope, c.scope), eq(invitations.id, inviteId))).for("update");
    if (!invite || invite.email !== c.email || invite.revokedAt || invite.expiresAt <= new Date()) {
      throw new HttpError(404, "Convite inválido, expirado ou destinado a outro e-mail.");
    }
    if (invite.acceptedAt && invite.acceptedBy !== c.userId) throw new HttpError(404, "Convite já foi aceito por outra conta.");
    if (!invite.acceptedAt) {
      if (!c.participantId) await tx.insert(guestUsers).values({ id: id(), scope: c.scope, userId: c.userId }).onConflictDoNothing();
      await tx.insert(memberships).values({
        id: id(), scope: c.scope, userId: c.userId, roomId: invite.roomId, boardId: invite.boardId,
        memberType: c.participantId ? "member" : "guest", addedBy: invite.invitedBy,
      }).onConflictDoNothing();
      await tx.update(invitations).set({ acceptedAt: new Date(), acceptedBy: c.userId })
        .where(and(eq(invitations.scope, c.scope), eq(invitations.id, inviteId), isNull(invitations.acceptedAt)));
    }
    return invite;
  });
  res.json(V.AcceptBoardInvitationResponse.parse({
    accepted: true,
    resourceName: accepted.roomId
      ? (await db.select({ name: rooms.name }).from(rooms).where(eq(rooms.id, accepted.roomId)))[0]?.name ?? "Sala"
      : (await db.select({ name: boards.name }).from(boards).where(eq(boards.id, accepted.boardId!)))[0]?.name ?? "Quadro",
  }));
});

router.post("/board-invitations/:id/resend", async (req, res) => {
  const c = context(res);
  const { id: inviteId } = V.ResendBoardInvitationParams.parse(req.params);
  res.status(201).json(V.ResendBoardInvitationResponse.parse(await resendInvitation(c, inviteId)));
});

router.post("/board-invitations/:id/revoke", async (req, res) => {
  const c = context(res);
  const { id: inviteId } = V.RevokeBoardInvitationParams.parse(req.params);
  const [invite] = await db.select().from(invitations).where(and(eq(invitations.scope, c.scope), eq(invitations.id, inviteId)));
  if (!invite || invite.acceptedAt) throw new HttpError(404, "Convite não encontrado ou já aceito.");
  const resource = invite.roomId
    ? await findRoom(c, invite.roomId, true)
    : invite.boardId ? await findBoard(c, invite.boardId, true) : null;
  if (!resource) throw new HttpError(404, "Convite não encontrado.");
  await db.update(invitations).set({ revokedAt: new Date() })
    .where(and(eq(invitations.scope, c.scope), eq(invitations.id, inviteId), isNull(invitations.acceptedAt)));
  if (invite.clerkInvitationId) {
    await clerkClient.invitations.revokeInvitation(invite.clerkInvitationId).catch(() => undefined);
  }
  res.sendStatus(204);
});

router.get("/boards/:id/labels", async (req, res) => {
  const c = context(res);
  const resource = await findBoard(c, req.params.id!);
  const rows = await db.select().from(labels).where(and(eq(labels.scope, c.scope), eq(labels.boardId, resource.boardId!))).orderBy(asc(labels.createdAt));
  res.json(V.ListBoardLabelsResponse.parse(rows.map(labelDto)));
});

router.post("/boards/:id/labels", async (req, res) => {
  const c = context(res);
  const resource = await findBoard(c, req.params.id!, true);
  const data = V.CreateBoardLabelBody.parse(req.body);
  const existing = await db.select({ id: labels.id }).from(labels).where(and(eq(labels.scope, c.scope), eq(labels.boardId, resource.boardId!)));
  if (existing.length >= 50) throw new HttpError(409, "Este quadro pode ter até 50 etiquetas.");
  if (!BOARD_LABEL_COLORS.includes(data.color as typeof BOARD_LABEL_COLORS[number])) throw new HttpError(400, "Escolha uma das dez cores disponíveis.");
  const [created] = await db.insert(labels).values({ id: id(), scope: c.scope, boardId: resource.boardId!, name: data.name.trim(), color: data.color, createdBy: c.userId }).returning();
  res.status(201).json(V.CreateBoardLabelResponse.parse(labelDto(created!)));
});

router.patch("/board-labels/:id", async (req, res) => {
  const c = context(res);
  const { id: labelId } = V.UpdateBoardLabelParams.parse(req.params);
  const { version, ...data } = V.UpdateBoardLabelBody.parse(req.body);
  const [before] = await db.select().from(labels).where(and(eq(labels.scope, c.scope), eq(labels.id, labelId)));
  if (!before) throw new HttpError(404, "Etiqueta não encontrada.");
  await findBoard(c, before.boardId, true);
  if (data.color && !BOARD_LABEL_COLORS.includes(data.color as typeof BOARD_LABEL_COLORS[number])) throw new HttpError(400, "Escolha uma das dez cores disponíveis.");
  const [updated] = await db.update(labels).set({
    ...data, ...(data.name ? { name: data.name.trim() } : {}),
    version: before.version + 1,
  }).where(and(eq(labels.scope, c.scope), eq(labels.id, labelId), eq(labels.version, version))).returning();
  if (!updated) throw new HttpError(409, "Esta etiqueta mudou. Recarregue antes de salvar.");
  res.json(V.UpdateBoardLabelResponse.parse(labelDto(updated)));
});

router.delete("/board-labels/:id", async (req, res) => {
  const c = context(res);
  const { id: labelId } = V.UpdateBoardLabelParams.parse(req.params);
  const [label] = await db.select().from(labels).where(and(eq(labels.scope, c.scope), eq(labels.id, labelId)));
  if (!label) throw new HttpError(404, "Etiqueta não encontrada.");
  await findBoard(c, label.boardId, true);
  await db.delete(labels).where(and(eq(labels.scope, c.scope), eq(labels.id, labelId)));
  res.sendStatus(204);
});

export default router;
