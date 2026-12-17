import { sql } from "drizzle-orm";
import { check, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeUsers } from "./lume-identity";

export const lumeMcpOauthClients = pgTable("lume_mcp_oauth_clients", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  name: text("name").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  grantTypes: text("grant_types").array().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("lume_mcp_oauth_client_redirect_check", sql`${t.redirectUri} = 'https://chatgpt.com/connector_platform_oauth_redirect'`),
  uniqueIndex("lume_mcp_oauth_clients_scope_id_unique").on(t.scope, t.id),
  index("lume_mcp_oauth_clients_scope_created_idx").on(t.scope, t.createdAt),
]);

export const lumeMcpOauthRequests = pgTable("lume_mcp_oauth_requests", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  requestHash: text("request_hash").notNull(),
  clientId: text("client_id").notNull().references(() => lumeMcpOauthClients.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  resource: text("resource").notNull(),
  issuer: text("issuer").notNull(),
  state: text("state").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  requestedScopes: text("requested_scopes").array().notNull(),
  boundUserId: text("bound_user_id").references(() => lumeUsers.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("lume_mcp_oauth_requests_hash_unique").on(t.requestHash),
  index("lume_mcp_oauth_requests_scope_expiry_idx").on(t.scope, t.expiresAt),
]);

export const lumeMcpOauthCodes = pgTable("lume_mcp_oauth_codes", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  codeHash: text("code_hash").notNull(),
  requestHash: text("request_hash").notNull(),
  clientId: text("client_id").notNull().references(() => lumeMcpOauthClients.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => lumeUsers.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  resource: text("resource").notNull(),
  issuer: text("issuer").notNull(),
  state: text("state").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  grantedScopes: text("granted_scopes").array().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("lume_mcp_oauth_codes_hash_unique").on(t.codeHash),
  uniqueIndex("lume_mcp_oauth_codes_request_unique").on(t.requestHash),
  index("lume_mcp_oauth_codes_scope_expiry_idx").on(t.scope, t.expiresAt),
]);

export const lumeMcpOauthGrants = pgTable("lume_mcp_oauth_grants", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull().references(() => lumeUsers.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull().references(() => lumeMcpOauthClients.id, { onDelete: "cascade" }),
  clientName: text("client_name").notNull(),
  resource: text("resource").notNull(),
  grantedScopes: text("granted_scopes").array().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
}, (t) => [
  index("lume_mcp_oauth_grants_owner_idx").on(t.scope, t.userId, t.createdAt),
  index("lume_mcp_oauth_grants_active_idx").on(t.scope, t.userId, t.revokedAt, t.expiresAt),
]);

export const lumeMcpOauthTokens = pgTable("lume_mcp_oauth_tokens", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  grantId: text("grant_id").notNull().references(() => lumeMcpOauthGrants.id, { onDelete: "cascade" }),
  accessTokenHash: text("access_token_hash").notNull(),
  refreshTokenHash: text("refresh_token_hash").notNull(),
  accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
  refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }).notNull(),
  refreshConsumedAt: timestamp("refresh_consumed_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_mcp_oauth_tokens_access_hash_unique").on(t.accessTokenHash),
  uniqueIndex("lume_mcp_oauth_tokens_refresh_hash_unique").on(t.refreshTokenHash),
  index("lume_mcp_oauth_tokens_grant_idx").on(t.scope, t.grantId, t.accessExpiresAt),
]);
