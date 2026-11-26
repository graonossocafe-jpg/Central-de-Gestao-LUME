import { Router } from "express";
import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";
import {
  db,
  lumeAccessCodeResources,
  lumeAccessCodes,
  lumeBoardGuestUsers,
  lumeBoardMemberships,
  lumeBoardRooms,
  lumeBoards,
  lumeUsers,
  lumeWorkspaceAuthorities,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, type Context } from "../lib/lume-context";
import { id } from "../lib/lume-data";
import { canManageRoom } from "../lib/lume-board-access";
import { hashInvitationCode, invitationCodeStatus, INVITATION_CODE_COOKIE, INVITATION_CODE_DAYS, normalizeInvitationCode, createInvitationCode } from "../lib/lume-invitation-codes";

const router = Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function requireAccessAdmin(c: Context) {
  if (c.demo || (c.workspaceRole !== "owner" && c.workspaceRole !== "admin")) {
    throw new HttpError(403, "Somente a pessoa proprietária e os administradores da Central podem gerenciar convites.");
  }
}

function requireOwner(c: Context) {
  if (c.demo || c.workspaceRole !== "owner") {
    throw new HttpError(403, "Somente a pessoa proprietária pode gerenciar administradores globais.");
  }
}

function pendingCode(row: typeof lumeAccessCodes.$inferSelect) {
  return !row.redeemedAt && !row.revokedAt && row.expiresAt > new Date();
}

async function createCode(
  c: Context,
  kind: "member" | "admin",
  resource?: { roomId: string | null; boardId: string | null },
  targetEmail?: string,
) {
  const generated = createInvitationCode();
  const now = new Date();
  const codeId = id();
  const expiresAt = new Date(now.getTime() + INVITATION_CODE_DAYS * 86400000);
  await db.transaction(async (tx) => {
    await tx.insert(lumeAccessCodes).values({
      id: codeId,
      scope: c.scope,
      kind,
      codeHash: generated.hash,
      targetEmail: targetEmail ?? null,
      createdBy: c.userId,
      expiresAt,
    });
    if (resource) {
      await tx.insert(lumeAccessCodeResources).values({
        id: id(),
        scope: c.scope,
        accessCodeId: codeId,
        roomId: resource.roomId,
        boardId: resource.boardId,
      });
    }
  });
  return V.CreatedInvitationCode.parse({
    id: codeId,
    code: generated.formatted,
    kind,
    expiresAt: expiresAt.toISOString(),
  });
}

async function createResourceCode(c: Context, kind: "room" | "board", resourceId: string) {
  requireAccessAdmin(c);
  if (kind === "room") {
    const [room] = await db.select().from(lumeBoardRooms).where(and(
      eq(lumeBoardRooms.scope, c.scope),
      eq(lumeBoardRooms.id, resourceId),
    ));
    if (!room || !canManageRoom(c, room)) throw new HttpError(404, "Sala não encontrada ou sem acesso.");
    return createCode(c, "member", { roomId: room.id, boardId: null });
  }
  const [found] = await db.select({ room: lumeBoardRooms, board: lumeBoards }).from(lumeBoards)
    .innerJoin(lumeBoardRooms, and(eq(lumeBoardRooms.scope, c.scope), eq(lumeBoardRooms.id, lumeBoards.roomId)))
    .where(and(eq(lumeBoards.scope, c.scope), eq(lumeBoards.id, resourceId)));
  if (!found || !canManageRoom(c, found.room)) throw new HttpError(404, "Quadro não encontrado ou sem acesso.");
  return createCode(c, "member", { roomId: null, boardId: found.board.id });
}

router.post("/access-codes/rooms/:id", async (req, res) => {
  res.status(201).json(await createResourceCode(context(res), "room", req.params.id!));
});

router.post("/access-codes/boards/:id", async (req, res) => {
  res.status(201).json(await createResourceCode(context(res), "board", req.params.id!));
});

router.post("/workspace/admin-access-codes", async (req, res) => {
  const c = context(res);
  requireOwner(c);
  const { email: rawEmail } = V.CreateAdminAccessCodeBody.parse(req.body);
  const email = rawEmail.trim().toLowerCase();
  if (!emailPattern.test(email) || email.length > 254) throw new HttpError(400, "Informe um e-mail válido.");
  if (email === c.email) throw new HttpError(400, "O código ADM deve ser destinado à conta do Gean, não à conta proprietária.");
  const [existingAdmin] = await db.select({ id: lumeUsers.id }).from(lumeUsers)
    .innerJoin(lumeWorkspaceAuthorities, and(
      eq(lumeWorkspaceAuthorities.scope, c.scope),
      eq(lumeWorkspaceAuthorities.userId, lumeUsers.id),
      eq(lumeWorkspaceAuthorities.role, "admin"),
      isNull(lumeWorkspaceAuthorities.revokedAt),
    ))
    .where(eq(lumeUsers.email, email)).limit(1);
  if (existingAdmin) throw new HttpError(409, "Esta conta já possui acesso ADM global.");
  const [pending] = await db.select({ id: lumeAccessCodes.id }).from(lumeAccessCodes).where(and(
    eq(lumeAccessCodes.scope, c.scope),
    eq(lumeAccessCodes.kind, "admin"),
    eq(lumeAccessCodes.targetEmail, email),
    isNull(lumeAccessCodes.redeemedAt),
    isNull(lumeAccessCodes.revokedAt),
    gt(lumeAccessCodes.expiresAt, new Date()),
  )).limit(1);
  if (pending) throw new HttpError(409, "Já existe um código ADM pendente para este e-mail.");
  res.status(201).json(await createCode(c, "admin", undefined, email));
});

router.get("/invitation-codes", async (_req, res) => {
  const c = context(res);
  requireAccessAdmin(c);
  const rows = await db.select().from(lumeAccessCodes)
    .where(eq(lumeAccessCodes.scope, c.scope))
    .orderBy(desc(lumeAccessCodes.createdAt))
    .limit(100);
  const codes = [];
  for (const row of rows) {
    const [resource] = await db.select().from(lumeAccessCodeResources).where(and(
      eq(lumeAccessCodeResources.scope, c.scope),
      eq(lumeAccessCodeResources.accessCodeId, row.id),
    )).limit(1);
    let resourceKind: "room" | "board" | null = null;
    let resourceId: string | null = null;
    let resourceName: string | null = null;
    if (resource?.roomId) {
      const [room] = await db.select({ id: lumeBoardRooms.id, name: lumeBoardRooms.name }).from(lumeBoardRooms).where(and(
        eq(lumeBoardRooms.scope, c.scope),
        eq(lumeBoardRooms.id, resource.roomId),
      ));
      if (room) ({ id: resourceId, name: resourceName } = room), resourceKind = "room";
    } else if (resource?.boardId) {
      const [board] = await db.select({ id: lumeBoards.id, name: lumeBoards.name }).from(lumeBoards).where(and(
        eq(lumeBoards.scope, c.scope),
        eq(lumeBoards.id, resource.boardId),
      ));
      if (board) ({ id: resourceId, name: resourceName } = board), resourceKind = "board";
    }
    codes.push({
      id: row.id,
      kind: row.kind,
      status: invitationCodeStatus(row),
      resourceKind,
      resourceId,
      resourceName,
      targetEmail: row.targetEmail,
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    });
  }
  res.json(V.InvitationCodes.parse({ codes }));
});

router.post("/invitation-codes/:id/revoke", async (req, res) => {
  const c = context(res);
  requireAccessAdmin(c);
  const { id: codeId } = V.RevokeInvitationCodeParams.parse(req.params);
  await db.transaction(async (tx) => {
    const [code] = await tx.select().from(lumeAccessCodes).where(and(
      eq(lumeAccessCodes.scope, c.scope),
      eq(lumeAccessCodes.id, codeId),
    )).for("update");
    if (!code) throw new HttpError(404, "Código não encontrado.");
    if (code.kind === "admin") requireOwner(c);
    if (!pendingCode(code)) throw new HttpError(409, "Este código não está mais pendente.");
    await tx.update(lumeAccessCodes).set({ revokedAt: new Date() }).where(eq(lumeAccessCodes.id, code.id));
  });
  res.sendStatus(204);
});

router.get("/workspace/admins", async (_req, res) => {
  const c = context(res);
  requireAccessAdmin(c);
  const rows = await db.select({
    userId: lumeWorkspaceAuthorities.userId,
    name: lumeUsers.name,
    email: lumeUsers.email,
    role: lumeWorkspaceAuthorities.role,
    grantedAt: lumeWorkspaceAuthorities.grantedAt,
  }).from(lumeWorkspaceAuthorities).innerJoin(lumeUsers, eq(lumeUsers.id, lumeWorkspaceAuthorities.userId))
    .where(and(
      eq(lumeWorkspaceAuthorities.scope, c.scope),
      isNull(lumeWorkspaceAuthorities.revokedAt),
    ))
    .orderBy(asc(lumeWorkspaceAuthorities.grantedAt));
  res.json(V.WorkspaceAdmins.parse({
    admins: rows.map((row) => ({
      ...row,
      email: row.email ?? null,
      grantedAt: row.grantedAt.toISOString(),
    })),
  }));
});

router.post("/workspace/admins/:userId/revoke", async (req, res) => {
  const c = context(res);
  requireOwner(c);
  const { userId } = V.RevokeWorkspaceAdminParams.parse(req.params);
  if (userId === c.userId) throw new HttpError(400, "A conta proprietária não pode revogar o próprio acesso.");
  const [authority] = await db.select().from(lumeWorkspaceAuthorities).where(and(
    eq(lumeWorkspaceAuthorities.scope, c.scope),
    eq(lumeWorkspaceAuthorities.userId, userId),
    isNull(lumeWorkspaceAuthorities.revokedAt),
  ));
  if (!authority || authority.role === "owner") throw new HttpError(404, "Administrador não encontrado.");
  await db.update(lumeWorkspaceAuthorities).set({ revokedAt: new Date() }).where(eq(lumeWorkspaceAuthorities.id, authority.id));
  res.sendStatus(204);
});

router.post("/invitation-codes/redeem", async (req, res) => {
  const c = context(res);
  if (c.demo) throw new HttpError(403, "Códigos reais não podem ser usados na demonstração.");
  const codeHash = req.signedCookies?.[INVITATION_CODE_COOKIE];
  if (typeof codeHash !== "string" || !/^[a-f0-9]{64}$/.test(codeHash)) {
    throw new HttpError(400, "Informe o código do convite antes de continuar.");
  }
  const result = await db.transaction(async (tx) => {
    const [code] = await tx.select().from(lumeAccessCodes).where(and(
      eq(lumeAccessCodes.scope, c.scope),
      eq(lumeAccessCodes.codeHash, codeHash),
    )).for("update");
    if (!code || !pendingCode(code)) throw new HttpError(404, "Código inválido, expirado, revogado ou já utilizado.");
    if (code.kind === "admin") {
      if (!c.email || c.email !== code.targetEmail) {
        throw new HttpError(403, "Este código ADM só pode ser resgatado pela conta com o e-mail verificado indicado.");
      }
      if (c.workspaceRole === "owner" || c.workspaceRole === "admin") {
        throw new HttpError(409, "Esta conta já possui acesso administrativo.");
      }
      const [activeAuthority] = await tx.select({ id: lumeWorkspaceAuthorities.id }).from(lumeWorkspaceAuthorities).where(and(
        eq(lumeWorkspaceAuthorities.scope, c.scope),
        eq(lumeWorkspaceAuthorities.userId, c.userId),
        isNull(lumeWorkspaceAuthorities.revokedAt),
      )).limit(1);
      if (activeAuthority) throw new HttpError(409, "Esta conta já possui uma função global.");
      await tx.insert(lumeWorkspaceAuthorities).values({
        id: id(), scope: c.scope, userId: c.userId, role: "admin", grantedBy: code.createdBy,
      });
      await tx.update(lumeAccessCodes).set({ redeemedAt: new Date(), redeemedBy: c.userId }).where(eq(lumeAccessCodes.id, code.id));
      return { accepted: true, role: "admin" as const, resourceNames: [] };
    }

    const [resource] = await tx.select().from(lumeAccessCodeResources).where(and(
      eq(lumeAccessCodeResources.scope, c.scope),
      eq(lumeAccessCodeResources.accessCodeId, code.id),
    )).limit(1);
    if (!resource) throw new HttpError(409, "O espaço deste convite não está mais disponível.");
    let resourceName: string | null = null;
    if (resource.roomId) {
      const [room] = await tx.select({ id: lumeBoardRooms.id, name: lumeBoardRooms.name }).from(lumeBoardRooms).where(and(
        eq(lumeBoardRooms.scope, c.scope), eq(lumeBoardRooms.id, resource.roomId),
      ));
      if (!room) throw new HttpError(409, "A sala deste convite não está mais disponível.");
      resourceName = room.name;
    } else if (resource.boardId) {
      const [board] = await tx.select({ id: lumeBoards.id, name: lumeBoards.name }).from(lumeBoards).where(and(
        eq(lumeBoards.scope, c.scope), eq(lumeBoards.id, resource.boardId),
      ));
      if (!board) throw new HttpError(409, "O quadro deste convite não está mais disponível.");
      resourceName = board.name;
    }
    await tx.insert(lumeBoardGuestUsers).values({ id: id(), scope: c.scope, userId: c.userId }).onConflictDoNothing();
    await tx.insert(lumeBoardMemberships).values({
      id: id(),
      scope: c.scope,
      userId: c.userId,
      roomId: resource.roomId,
      boardId: resource.boardId,
      memberType: "member",
      addedBy: code.createdBy,
    }).onConflictDoNothing();
    await tx.update(lumeAccessCodes).set({ redeemedAt: new Date(), redeemedBy: c.userId }).where(eq(lumeAccessCodes.id, code.id));
    return { accepted: true, role: "member" as const, resourceNames: resourceName ? [resourceName] : [] };
  });
  res.clearCookie(INVITATION_CODE_COOKIE, { signed: true, httpOnly: true, sameSite: "lax", secure: req.secure, path: "/" });
  res.json(V.InvitationCodeRedemption.parse(result));
});

export default router;
