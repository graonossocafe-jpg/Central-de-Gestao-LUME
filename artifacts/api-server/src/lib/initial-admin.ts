import { createClerkClient } from "@clerk/express";
import { INITIAL_ADMIN_MARKER as marker, withLumeRoleWriteLock, type RoleClient, type IdentityUser as User } from "./lume-role-writes";

export type AdminIdentity = Pick<User, "id" | "primaryEmailAddressId" | "emailAddresses" | "publicMetadata" | "privateMetadata">;

/** Only trusted server configuration and a provider-verified PRIMARY email count.
 * Never use a browser claim, unsafeMetadata, display name or demo identity here.
 * The private marker survives later role changes, so revocation stays revoked.
 */
export function shouldGrantInitialAdmin(user: AdminIdentity, configuredEmail: string | undefined): boolean {
  const email = configuredEmail?.trim().toLowerCase();
  if (!email || user.privateMetadata[marker] === true) return false;
  return user.emailAddresses.some(address =>
    address.id === user.primaryEmailAddressId &&
    address.emailAddress.toLowerCase() === email &&
    address.verification?.status === "verified",
  );
}

async function processInitialAdmin(client: RoleClient, snapshot: User, configuredEmail: string | undefined) {
  const email = configuredEmail?.trim().toLowerCase();
  const matches = (user: User) => user.emailAddresses.some(address =>
    address.id === user.primaryEmailAddressId && address.emailAddress.toLowerCase() === email);
  if (!email || !matches(snapshot)) return { user: snapshot, status: "not_eligible" as const };
  return withLumeRoleWriteLock(snapshot.id, async () => {
    // The snapshot may predate another grant, an operator revocation or an
    // email change. The private marker and primary email must be read HERE.
    const user = await client.users.getUser(snapshot.id);
    if (!matches(user)) return { user, status: "not_eligible" as const };
    if (user.privateMetadata[marker] === true) return { user, status: "already_processed" as const };
    if (!shouldGrantInitialAdmin(user, email)) return { user, status: "not_eligible" as const };
    const updated = await client.users.updateUserMetadata(user.id, {
      publicMetadata: { role: "admin" },
      privateMetadata: { [marker]: true },
    });
    return { user: updated, status: "granted" as const };
  });
}

export async function grantInitialAdmin(client: RoleClient, user: User, email = process.env.LUME_INITIAL_ADMIN_EMAIL): Promise<User> {
  return (await processInitialAdmin(client, user, email)).user;
}

/** Runs in EACH environment using that runtime's own Clerk instance.
 * A missing account waits for normal verified signup: no default password,
 * account linking by name, emailed login link, or workspace production secret.
 */
export async function provisionConfiguredInitialAdmin(options?: { client: RoleClient; email: string | undefined }) {
  // Supplying isolated options NEVER falls back to the shared owner config.
  const email = (options ? options.email : process.env.LUME_INITIAL_ADMIN_EMAIL)?.trim().toLowerCase();
  if (!email) return "not_configured";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Invalid initial administrator configuration");
  const client = options ? options.client : createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const result = await client.users.getUserList({ emailAddress: [email], limit: 100 });
  const candidates = result.data.filter(user =>
    user.emailAddresses.some(address => address.id === user.primaryEmailAddressId && address.emailAddress.toLowerCase() === email),
  );
  if (candidates.length > 1) throw new Error("Ambiguous initial administrator identity");
  const user = candidates[0];
  if (!user || !user.emailAddresses.some(address => address.id === user.primaryEmailAddressId && address.verification?.status === "verified")) return "awaiting_verified_signup";
  const processed = await processInitialAdmin(client, user, email);
  return processed.status === "not_eligible" ? "awaiting_verified_signup" : processed.status;
}
