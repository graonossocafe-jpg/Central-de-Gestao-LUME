import { createClerkClient } from "@clerk/express";

type Clerk = ReturnType<typeof createClerkClient>;
type User = Awaited<ReturnType<Clerk["users"]["getUser"]>>;
export type AdminIdentity = Pick<User, "id" | "primaryEmailAddressId" | "emailAddresses" | "publicMetadata" | "privateMetadata">;
const marker = "lumeInitialAdminGranted";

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

export async function grantInitialAdmin(client: Clerk, user: User, email = process.env.LUME_INITIAL_ADMIN_EMAIL): Promise<User> {
  if (!shouldGrantInitialAdmin(user, email)) return user;
  // Clerk merges metadata and updates both fields in the same provider call.
  return client.users.updateUserMetadata(user.id, {
    publicMetadata: { role: "admin" },
    privateMetadata: { [marker]: true },
  });
}

/** Runs in EACH environment using that runtime's own Clerk instance.
 * A missing account waits for normal verified signup: no default password,
 * account linking by name, emailed login link, or workspace production secret.
 */
export async function provisionConfiguredInitialAdmin() {
  const email = process.env.LUME_INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return "not_configured";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Invalid initial administrator configuration");
  const client = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
  const result = await client.users.getUserList({ emailAddress: [email], limit: 100 });
  const candidates = result.data.filter(user =>
    user.emailAddresses.some(address => address.id === user.primaryEmailAddressId && address.emailAddress.toLowerCase() === email),
  );
  if (candidates.length > 1) throw new Error("Ambiguous initial administrator identity");
  const user = candidates[0];
  if (!user || !user.emailAddresses.some(address => address.id === user.primaryEmailAddressId && address.verification?.status === "verified")) return "awaiting_verified_signup";
  if (user.privateMetadata[marker] === true) return "already_processed";
  await grantInitialAdmin(client, user, email);
  return "granted";
}
