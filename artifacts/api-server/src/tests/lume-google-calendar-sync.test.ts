import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  db,
  lumeActivity,
  lumeGoogleCalendarConnections,
  lumeGoogleCalendarEvents,
  lumeMeetings,
  lumeParticipants,
} from "@workspace/db";
import type { Context } from "../lib/lume-context";
import { encryptGoogleRefreshToken } from "../lib/google-calendar-provider";
import { syncGoogleCalendarForUser } from "../lib/lume-google-calendar-sync";

test("Google sync sends attendee invites, imports linked reschedules, and applies external cancellations", async () => {
  const oldSecret = process.env.SESSION_SECRET;
  const oldClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const oldClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const oldFetch = globalThis.fetch;
  process.env.SESSION_SECRET = "test-calendar-session";
  process.env.GOOGLE_OAUTH_CLIENT_ID = "test-calendar-client";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-calendar-secret";

  const scope = `google-sync-test:${randomUUID()}`;
  const userId = randomUUID();
  const participantId = randomUUID();
  const meetingId = randomUUID();
  const startsAt = new Date(Date.now() + 24 * 60 * 60_000);
  const externalChanges: Array<Record<string, unknown>> = [];
  const providerCalls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  let createdEvent: Record<string, unknown> | null = null;

  const context: Context = {
    scope, userId, name: "Mentora Teste", role: "admin", demo: false,
    participantId: null, assignedIds: [], email: "mentor@example.com",
  };

  try {
    await db.insert(lumeParticipants).values({
      id: participantId, scope, name: "Iluminado Teste", email: "iluminado@example.com",
    });
    await db.insert(lumeMeetings).values({
      id: meetingId, scope, participantId, title: "Mentoria inicial", type: "extra",
      startsAt, duration: 60, mentor: "Mentora Teste", status: "scheduled",
      summary: "", requestId: randomUUID(), calendarOwnerId: userId,
    });
    await db.insert(lumeGoogleCalendarConnections).values({
      id: randomUUID(), scope, userId, googleSubject: "google-subject",
      email: "mentor@gmail.com", refreshTokenCiphertext: encryptGoogleRefreshToken("refresh-test"),
    });

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : undefined;
      providerCalls.push({ url, method, body });
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "access-test" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (!url.startsWith("https://www.googleapis.com/calendar/v3/calendars/primary/events")) {
        return new Response("unexpected provider request", { status: 500 });
      }
      if (method === "POST") {
        createdEvent = {
          id: "google-event-test",
          status: "confirmed",
          updated: "2026-11-25T00:00:00.000Z",
          ...body,
        };
        return new Response(JSON.stringify(createdEvent), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (method === "PATCH") {
        createdEvent = { ...(createdEvent ?? {}), ...body, updated: "2026-11-25T00:30:00.000Z" };
        return new Response(JSON.stringify(createdEvent), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ items: externalChanges }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

    const first = await syncGoogleCalendarForUser(context);
    assert.equal(first.createdInGoogle, 1);
    const inviteCall = providerCalls.find((call) => call.method === "POST" && call.url.includes("/calendar/v3/"));
    assert.ok(inviteCall);
    assert.equal(inviteCall.url.includes("sendUpdates=all"), true);
    assert.deepEqual(inviteCall.body?.attendees, [{ email: "iluminado@example.com" }]);
    assert.equal((inviteCall.body?.extendedProperties as { private: Record<string, string> }).private.lumeMeetingId, meetingId);

    const futureStart = new Date(startsAt.getTime() + 2 * 60 * 60_000).toISOString();
    externalChanges.push({
      ...(createdEvent ?? {}),
      status: "confirmed",
      summary: "Mentoria remarcada pelo Google",
      updated: "2026-11-25T01:30:00.000Z",
      start: { dateTime: futureStart },
      end: { dateTime: new Date(new Date(futureStart).getTime() + 90 * 60_000).toISOString() },
    });
    const second = await syncGoogleCalendarForUser(context);
    assert.equal(second.updatedFromGoogle, 1);
    const [rescheduled] = await db.select().from(lumeMeetings).where(and(eq(lumeMeetings.scope, scope), eq(lumeMeetings.id, meetingId)));
    assert.equal(rescheduled.title, "Mentoria remarcada pelo Google");
    assert.equal(rescheduled.duration, 90);
    assert.equal(rescheduled.startsAt.toISOString(), futureStart);

    externalChanges[0] = { ...externalChanges[0], status: "cancelled", updated: "2026-11-25T02:30:00.000Z" };
    const third = await syncGoogleCalendarForUser(context);
    assert.equal(third.cancellations, 1);
    const [cancelled] = await db.select().from(lumeMeetings).where(and(eq(lumeMeetings.scope, scope), eq(lumeMeetings.id, meetingId)));
    assert.equal(cancelled.status, "cancelled");
  } finally {
    globalThis.fetch = oldFetch;
    if (oldSecret === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = oldSecret;
    if (oldClientId === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID; else process.env.GOOGLE_OAUTH_CLIENT_ID = oldClientId;
    if (oldClientSecret === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_SECRET; else process.env.GOOGLE_OAUTH_CLIENT_SECRET = oldClientSecret;
    await db.delete(lumeGoogleCalendarEvents).where(eq(lumeGoogleCalendarEvents.scope, scope));
    await db.delete(lumeGoogleCalendarConnections).where(eq(lumeGoogleCalendarConnections.scope, scope));
    await db.delete(lumeActivity).where(eq(lumeActivity.scope, scope));
    await db.delete(lumeMeetings).where(eq(lumeMeetings.scope, scope));
    await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  }
});

test("Google deletions are reconciled before Central can recreate the event", async () => {
  const oldSecret = process.env.SESSION_SECRET;
  const oldClientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const oldClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const oldFetch = globalThis.fetch;
  process.env.SESSION_SECRET = "test-calendar-session";
  process.env.GOOGLE_OAUTH_CLIENT_ID = "test-calendar-client";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-calendar-secret";

  const scope = `google-delete-test:${randomUUID()}`;
  const userId = randomUUID();
  const participantId = randomUUID();
  const meetingId = randomUUID();
  const calls: Array<{ method: string; url: string }> = [];
  const context: Context = {
    scope, userId, name: "Mentora Teste", role: "admin", demo: false,
    participantId: null, assignedIds: [], email: "mentor@example.com",
  };

  try {
    await db.insert(lumeParticipants).values({
      id: participantId, scope, name: "Iluminado Teste", email: "iluminado@example.com",
    });
    await db.insert(lumeMeetings).values({
      id: meetingId, scope, participantId, title: "Encontro removido no Google", type: "extra",
      startsAt: new Date(Date.now() + 24 * 60 * 60_000), duration: 60, mentor: "Mentora Teste",
      status: "scheduled", summary: "", requestId: randomUUID(), version: 1, calendarOwnerId: userId,
    });
    await db.insert(lumeGoogleCalendarConnections).values({
      id: randomUUID(), scope, userId, googleSubject: "google-subject", email: "mentor@gmail.com",
      refreshTokenCiphertext: encryptGoogleRefreshToken("refresh-test"),
    });
    await db.insert(lumeGoogleCalendarEvents).values({
      id: randomUUID(), scope, meetingId, ownerUserId: userId, calendarId: "primary",
      eventId: "removed-google-event", syncStatus: "synced", syncError: "",
      lastSyncedAt: new Date(Date.now() - 60 * 60_000),
      lastGoogleUpdatedAt: new Date(Date.now() - 60 * 60_000),
      lastCentralVersion: 1,
    });

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url });
      if (url === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "access-test" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (method === "GET" && url.includes("/events/removed-google-event")) {
        return new Response("not found", { status: 404 });
      }
      if (method === "GET" && url.includes("/events?")) {
        return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("unexpected provider request", { status: 500 });
    }) as typeof fetch;

    const result = await syncGoogleCalendarForUser(context);
    const [cancelled] = await db.select().from(lumeMeetings).where(and(eq(lumeMeetings.scope, scope), eq(lumeMeetings.id, meetingId)));
    assert.equal(result.cancellations, 1);
    assert.equal(cancelled.status, "cancelled");
    assert.equal(calls.some((call) => call.method === "POST" && call.url.includes("/calendar/v3/")), false);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldSecret === undefined) delete process.env.SESSION_SECRET; else process.env.SESSION_SECRET = oldSecret;
    if (oldClientId === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_ID; else process.env.GOOGLE_OAUTH_CLIENT_ID = oldClientId;
    if (oldClientSecret === undefined) delete process.env.GOOGLE_OAUTH_CLIENT_SECRET; else process.env.GOOGLE_OAUTH_CLIENT_SECRET = oldClientSecret;
    await db.delete(lumeGoogleCalendarEvents).where(eq(lumeGoogleCalendarEvents.scope, scope));
    await db.delete(lumeGoogleCalendarConnections).where(eq(lumeGoogleCalendarConnections.scope, scope));
    await db.delete(lumeActivity).where(eq(lumeActivity.scope, scope));
    await db.delete(lumeMeetings).where(eq(lumeMeetings.scope, scope));
    await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  }
});
