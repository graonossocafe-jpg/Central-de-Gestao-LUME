/**
 * Trusted operator only. Never exposed as a public HTTP route.
 * Example: pnpm --filter @workspace/api-server provision-access --email <verified-email> --role admin --confirm
 * Does not create accounts or passwords and never grants access by name alone.
 */
import { createClerkClient } from "@clerk/express";
import { db, pool, lumeUsers, lumeParticipants, lumeAssignments } from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { assignLumeRole, type LumeRole } from "../lib/lume-role-writes";

const args = process.argv.slice(2);
const value = (name: string) => args[args.indexOf(name) + 1];
const has = (name: string) => args.includes(name);
async function main() {
  if (!has("--confirm") || !has("--email") || !has("--role")) throw new Error("Requer --email, --role e --confirm. Altera permissões reais. Consulte docs/lume/OPERACAO.md.");
  const email = value("--email")?.trim().toLowerCase();
  const role = value("--role");
  if (!email || !["admin", "mentor", "professional", "operational", "participant"].includes(role ?? "")) throw new Error("E-mail e função válidos obrigatórios.");
  const clerk = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const found = await clerk.users.getUserList({ emailAddress: [email], limit: 100 });
  const matched = found.data.filter((u) => u.emailAddresses.some((e) => e.id === u.primaryEmailAddressId && e.emailAddress.toLowerCase() === email && e.verification?.status === "verified"));
  if (matched.length !== 1) throw new Error("É necessária exatamente uma conta com e-mail principal confirmado. Nenhuma permissão foi alterada.");
  const user = matched[0]!;
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || "Conta LUME";
  // Preflight references before touching the identity provider.
  const participantId = has("--link-participant") ? value("--link-participant") : undefined;
  const assignmentId = has("--mentor-of") ? value("--mentor-of") : undefined;
  for (const id of [participantId, assignmentId].filter(Boolean)) {
    const [p] = await db.select().from(lumeParticipants).where(and(eq(lumeParticipants.id, id!), eq(lumeParticipants.scope, "live")));
    if (!p) throw new Error("Participante real não encontrado.");
    if (id === participantId && (p.email.toLowerCase() !== email || (p.ownerId && p.ownerId !== user.id))) throw new Error("O cadastro não corresponde à identidade confirmada. Revisão manual necessária.");
  }
  if (participantId) {
    const [owned] = await db.select().from(lumeParticipants).where(and(eq(lumeParticipants.scope, "live"), eq(lumeParticipants.ownerId, user.id)));
    if (owned && owned.id !== participantId) throw new Error("A conta já possui outra ficha. Mesclagem exige conferência manual.");
  }
  if (assignmentId && role !== "mentor") throw new Error("--mentor-of requer função mentor.");
  await db.insert(lumeUsers).values({ id: user.id, name }).onConflictDoUpdate({ target: lumeUsers.id, set: { name } });
  if (participantId) await db.update(lumeParticipants).set({ ownerId: user.id, version: sql`${lumeParticipants.version} + 1` }).where(and(eq(lumeParticipants.id, participantId), eq(lumeParticipants.scope, "live")));
  if (assignmentId) {
    await db.insert(lumeAssignments).values({ id: randomUUID(), scope: "live", userId: user.id, participantId: assignmentId, kind: "mentor", revokedAt: has("--revoke") ? new Date() : null })
      .onConflictDoUpdate({ target: [lumeAssignments.scope, lumeAssignments.userId, lumeAssignments.participantId, lumeAssignments.kind], set: { revokedAt: has("--revoke") ? new Date() : null } });
  }
  await assignLumeRole(clerk, user.id, role as LumeRole);
  console.log("Permissão confirmada no provedor de identidade. A próxima requisição aplica a função e as atribuições atuais.");
}
main().catch((error) => { console.error(error instanceof Error ? error.message : "Não foi possível provisionar o acesso."); process.exitCode = 1; }).finally(() => pool.end());
