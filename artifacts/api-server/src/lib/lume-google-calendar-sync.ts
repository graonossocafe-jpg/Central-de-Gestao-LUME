import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import {
  db,
  lumeGoogleCalendarConnections as connections,
  lumeGoogleCalendarEvents as links,
  lumeMeetings as meetings,
  lumeParticipants as people,
} from "@workspace/db";
import { canSeePerson, HttpError, type Context } from "./lume-context";
import { audit, id } from "./lume-data";
import { googleCalendarConfigured, googleCalendarRequest, revokeGoogleRefreshToken, type GoogleCalendarEvent } from "./google-calendar-provider";
import { syncCircleSessionSchedulingTasks } from "./lume-scheduling-tasks";

const APP_TAG = "central-lume";
type MeetingWithEmail = {
  meeting: typeof meetings.$inferSelect;
  participantName: string;
  participantEmail: string;
};
type LinkRow = typeof links.$inferSelect;
type GoogleEventList = { items?: GoogleCalendarEvent[]; nextPageToken?: string };

export async function listGoogleCalendarEventsForUser(c: Context, startsAt: Date, endsAt: Date) {
  const connection = await connectionFor(c.scope, c.userId);
  if (!connection) return [];
  const query = new URLSearchParams({
    timeMin: startsAt.toISOString(),
    timeMax: endsAt.toISOString(),
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "250",
  });
  const result = await googleCalendarRequest<GoogleEventList>(
    connection.refreshTokenCiphertext,
    `${eventPath(connection.calendarId)}?${query.toString()}`,
  );
  return (result.items ?? []).filter((event) => event.status !== "cancelled");
}

export async function createGoogleCalendarBlockForUser(
  c: Context,
  idempotencyId: string,
  event: { title: string; description: string; startsAt: Date; endsAt: Date },
) {
  const connection = await connectionFor(c.scope, c.userId);
  if (!connection) return { connected: false, eventId: null };
  const eventId = `lume${idempotencyId.replaceAll("-", "").toLowerCase()}`;
  try {
    await googleCalendarRequest<GoogleCalendarEvent>(
      connection.refreshTokenCiphertext,
      eventPath(connection.calendarId),
      {
        method: "POST",
        body: {
          id: eventId,
          summary: event.title,
          description: event.description,
          start: { dateTime: event.startsAt.toISOString(), timeZone: "America/Sao_Paulo" },
          end: { dateTime: event.endsAt.toISOString(), timeZone: "America/Sao_Paulo" },
          extendedProperties: {
            private: { lumeApp: APP_TAG, lumeScope: c.scope, lumePersonalEventId: idempotencyId },
          },
        },
      },
    );
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409) throw error;
  }
  return { connected: true, eventId };
}

export async function cancelGoogleCalendarBlockForUser(c: Context, eventId: string | null) {
  if (!eventId) return;
  const connection = await connectionFor(c.scope, c.userId);
  if (!connection) return;
  try {
    await googleCalendarRequest<GoogleCalendarEvent>(
      connection.refreshTokenCiphertext,
      `${eventPath(connection.calendarId, eventId)}?sendUpdates=none`,
      { method: "PATCH", body: { status: "cancelled" } },
    );
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 404) throw error;
  }
}

/** Moves the person's own block; one that no longer exists in Google changes nothing there. */
export async function moveGoogleCalendarBlockForUser(c: Context, eventId: string | null, startsAt: Date, endsAt: Date) {
  if (!eventId) return;
  const connection = await connectionFor(c.scope, c.userId);
  if (!connection) return;
  try {
    await googleCalendarRequest<GoogleCalendarEvent>(
      connection.refreshTokenCiphertext,
      `${eventPath(connection.calendarId, eventId)}?sendUpdates=none`,
      { method: "PATCH", body: {
        start: { dateTime: startsAt.toISOString(), timeZone: "America/Sao_Paulo" },
        end: { dateTime: endsAt.toISOString(), timeZone: "America/Sao_Paulo" },
      } },
    );
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 404) throw error;
  }
}

async function meetingWithEmail(scope: string, meetingId: string): Promise<MeetingWithEmail | null> {
  const [row] = await db.select({ meeting: meetings, participantName: people.name, participantEmail: people.email })
    .from(meetings).innerJoin(people, eq(meetings.participantId, people.id))
    .where(and(eq(meetings.scope, scope), eq(meetings.id, meetingId)));
  return row ?? null;
}

async function linkFor(scope: string, meetingId: string) {
  const [row] = await db.select().from(links).where(and(eq(links.scope, scope), eq(links.meetingId, meetingId)));
  return row ?? null;
}

async function connectionFor(scope: string, userId: string) {
  const [row] = await db.select().from(connections).where(and(eq(connections.scope, scope), eq(connections.userId, userId)));
  return row ?? null;
}

async function saveLink(scope: string, meetingId: string, ownerUserId: string, data: Partial<LinkRow>) {
  const now = new Date();
  await db.insert(links).values({
    id: id(), scope, meetingId, ownerUserId, calendarId: "primary",
    eventId: null, syncStatus: "pending", syncError: "", lastSyncedAt: null,
    lastGoogleUpdatedAt: null, lastCentralVersion: null, updatedAt: now, ...data,
  }).onConflictDoUpdate({
    target: [links.scope, links.meetingId],
    set: { ...data, ownerUserId, updatedAt: now },
  });
}

function eventPath(calendarId: string, eventId?: string) {
  return `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events${eventId ? `/${encodeURIComponent(eventId)}` : ""}`;
}

function deterministicGoogleEventId(meeting: typeof meetings.$inferSelect) {
  return `lume${meeting.id.replaceAll("-", "")}${meeting.version.toString(16)}`;
}

async function insertOrRecoverGoogleEvent(
  refreshToken: string,
  calendarId: string,
  row: MeetingWithEmail,
  scope: string,
  includeAttendee: boolean,
) {
  const eventId = deterministicGoogleEventId(row.meeting);
  try {
    return await googleCalendarRequest<GoogleCalendarEvent>(
      refreshToken,
      `${eventPath(calendarId)}?sendUpdates=all`,
      { method: "POST", body: { ...eventPayload(row, scope, includeAttendee), id: eventId } },
    );
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== 409) throw error;
    const existing = await googleCalendarRequest<GoogleCalendarEvent>(refreshToken, eventPath(calendarId, eventId));
    if (existing.status === "cancelled") throw new HttpError(409, "O evento está cancelado no Google e será conciliado com a Central.");
    return existing;
  }
}

function eventPayload(row: MeetingWithEmail, scope: string, includeAttendee: boolean) {
  const { meeting, participantEmail } = row;
  const end = new Date(meeting.startsAt.getTime() + meeting.duration * 60_000);
  return {
    summary: meeting.title,
    description: "Encontro agendado pela Central LUME.",
    start: { dateTime: meeting.startsAt.toISOString(), timeZone: "America/Sao_Paulo" },
    end: { dateTime: end.toISOString(), timeZone: "America/Sao_Paulo" },
    extendedProperties: {
      private: { lumeApp: `${APP_TAG}:${scope}`, lumeScope: scope, lumeMeetingId: meeting.id },
    },
    ...(includeAttendee && participantEmail.trim() ? { attendees: [{ email: participantEmail.trim() }] } : {}),
  };
}

function providerErrorMessage(error: unknown) {
  if (error instanceof HttpError) return error.message;
  return "Não foi possível sincronizar este encontro com o Google.";
}

export async function syncMeetingToGoogle(scope: string, meetingId: string, fallbackOwnerId: string) {
  const row = await meetingWithEmail(scope, meetingId);
  if (!row) throw new HttpError(404, "Encontro não encontrado.");
  const existingLink = await linkFor(scope, meetingId);
  const ownerUserId = existingLink?.ownerUserId ?? row.meeting.calendarOwnerId ?? fallbackOwnerId;
  const connection = await connectionFor(scope, ownerUserId);
  if (!connection) return "not_linked" as const;

  if (!existingLink?.eventId && !row.participantEmail.trim()) {
    await saveLink(scope, meetingId, ownerUserId, {
      syncStatus: "error",
      syncError: "Adicione o e-mail do participante para enviar o convite.",
      eventId: null,
      lastCentralVersion: row.meeting.version,
    });
    return "error" as const;
  }

  try {
    let event: GoogleCalendarEvent;
    const cancelled = row.meeting.status === "cancelled";
    if (existingLink?.eventId) {
      let remote: GoogleCalendarEvent | null = null;
      try {
        remote = await googleCalendarRequest<GoogleCalendarEvent>(
          connection.refreshTokenCiphertext,
          eventPath(connection.calendarId, existingLink.eventId),
        );
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 404) throw error;
      }
      if (cancelled && (!remote || remote.status === "cancelled")) {
        event = remote ?? { id: existingLink.eventId, status: "cancelled", updated: new Date().toISOString() };
      } else if (!cancelled && (!remote || remote.status === "cancelled")) {
        event = await insertOrRecoverGoogleEvent(connection.refreshTokenCiphertext, connection.calendarId, row, scope, true);
      } else {
        const attendeeAlreadyPresent = Boolean(
          row.participantEmail.trim()
          && remote?.attendees?.some((attendee) => attendee.email?.toLowerCase() === row.participantEmail.trim().toLowerCase()),
        );
        event = await googleCalendarRequest<GoogleCalendarEvent>(
          connection.refreshTokenCiphertext,
          `${eventPath(connection.calendarId, existingLink.eventId)}?sendUpdates=all`,
          {
            method: "PATCH",
            body: cancelled
              ? { status: "cancelled" }
              : eventPayload(row, scope, Boolean(row.participantEmail.trim()) && !attendeeAlreadyPresent),
          },
        );
      }
    } else {
      if (cancelled) return "not_linked" as const;
      event = await insertOrRecoverGoogleEvent(connection.refreshTokenCiphertext, connection.calendarId, row, scope, true);
    }
    const syncedAt = new Date();
    await saveLink(scope, meetingId, ownerUserId, {
      calendarId: connection.calendarId,
      eventId: event.id ?? existingLink?.eventId ?? null,
      syncStatus: "synced",
      syncError: "",
      lastSyncedAt: syncedAt,
      lastGoogleUpdatedAt: existingLink && event.updated ? new Date(event.updated) : null,
      lastCentralVersion: row.meeting.version,
    });
    if (row.meeting.calendarOwnerId !== ownerUserId) {
      await db.update(meetings).set({ calendarOwnerId: ownerUserId })
        .where(and(eq(meetings.scope, scope), eq(meetings.id, meetingId)));
    }
    return "synced" as const;
  } catch (error) {
    await saveLink(scope, meetingId, ownerUserId, {
      eventId: existingLink?.eventId ?? null,
      syncStatus: "error",
      syncError: providerErrorMessage(error),
      lastCentralVersion: row.meeting.version,
    });
    return "error" as const;
  }
}

async function listLumeEvents(connection: typeof connections.$inferSelect, scope: string) {
  const events: GoogleCalendarEvent[] = [];
  let pageToken: string | undefined;
  do {
    const query = new URLSearchParams({
      privateExtendedProperty: `lumeApp=${APP_TAG}:${scope}`,
      showDeleted: "true",
      maxResults: "2500",
      ...(pageToken ? { pageToken } : {}),
    });
    const result = await googleCalendarRequest<GoogleEventList>(
      connection.refreshTokenCiphertext,
      `${eventPath(connection.calendarId)}?${query.toString()}`,
    );
    events.push(...(result.items ?? []));
    pageToken = result.nextPageToken;
  } while (pageToken);
  return events;
}

async function addMissingMappedEvents(
  c: Context,
  connection: typeof connections.$inferSelect,
  listedEvents: GoogleCalendarEvent[],
) {
  const listedIds = new Set(listedEvents.map((event) => event.id).filter((eventId): eventId is string => Boolean(eventId)));
  const mappedRows = await db.select({ link: links, participantId: meetings.participantId })
    .from(links)
    .innerJoin(meetings, and(eq(meetings.scope, links.scope), eq(meetings.id, links.meetingId)))
    .where(and(
    eq(links.scope, c.scope),
    eq(links.ownerUserId, connection.userId),
  ));
  const mappedEvents = mappedRows.filter((row) => canSeePerson(c, row.participantId)).map((row) => row.link);
  const missingMappings = mappedEvents.filter((link) => link.eventId && !listedIds.has(link.eventId));
  const missingEvents = await Promise.all(missingMappings.map(async (link): Promise<GoogleCalendarEvent> => {
    try {
      return await googleCalendarRequest<GoogleCalendarEvent>(
        connection.refreshTokenCiphertext,
        eventPath(connection.calendarId, link.eventId!),
      );
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 404) throw error;
      return {
        id: link.eventId!,
        status: "cancelled",
        updated: new Date().toISOString(),
        extendedProperties: {
          private: { lumeApp: `${APP_TAG}:${c.scope}`, lumeScope: c.scope, lumeMeetingId: link.meetingId },
        },
      };
    }
  }));
  const byId = new Map<string, GoogleCalendarEvent>();
  for (const event of [...listedEvents, ...missingEvents]) if (event.id) byId.set(event.id, event);
  return { events: [...byId.values()], mappedEvents };
}

function eventStart(event: GoogleCalendarEvent) {
  return event.start?.dateTime ? new Date(event.start.dateTime) : null;
}

function eventDuration(event: GoogleCalendarEvent, startsAt: Date) {
  const end = event.end?.dateTime ? new Date(event.end.dateTime) : null;
  if (!end || end <= startsAt) return null;
  const minutes = Math.round((end.getTime() - startsAt.getTime()) / 60_000);
  return minutes >= 10 && minutes <= 480 ? minutes : null;
}

export async function syncGoogleCalendarForUser(c: Context) {
  const connection = await connectionFor(c.scope, c.userId);
  if (!connection) throw new HttpError(409, "Conecte sua conta Google antes de sincronizar.");
  const result = {
    updatedFromGoogle: 0,
    createdInGoogle: 0,
    updatedInGoogle: 0,
    cancellations: 0,
    conflicts: 0,
    errors: 0,
    lastSyncedAt: new Date().toISOString(),
  };

  const { events, mappedEvents } = await addMissingMappedEvents(
    c,
    connection,
    await listLumeEvents(connection, c.scope),
  );
  const mappedByEventId = new Map(mappedEvents.filter((link) => link.eventId).map((link) => [link.eventId!, link]));
  for (const event of events) {
    const privateProperties = event.extendedProperties?.private;
    if (!event.id) continue;
    const mappedLink = mappedByEventId.get(event.id);
    const isTaggedForThisScope = privateProperties?.lumeApp === `${APP_TAG}:${c.scope}` && privateProperties?.lumeScope === c.scope;
    const meetingId = isTaggedForThisScope ? privateProperties?.lumeMeetingId : mappedLink?.meetingId;
    if (!meetingId || (!isTaggedForThisScope && !mappedLink)) continue;
    const row = await meetingWithEmail(c.scope, meetingId);
    if (!row || !canSeePerson(c, row.meeting.participantId)) continue;
    let link = await linkFor(c.scope, meetingId);
    if (!link) {
      if (row.meeting.calendarOwnerId && row.meeting.calendarOwnerId !== c.userId) continue;
      await saveLink(c.scope, meetingId, c.userId, {
        calendarId: connection.calendarId, eventId: event.id, syncStatus: "synced",
        syncError: "", lastGoogleUpdatedAt: event.updated ? new Date(event.updated) : null,
        lastSyncedAt: new Date(), lastCentralVersion: row.meeting.version,
      });
      link = await linkFor(c.scope, meetingId);
    }
    if (!link || link.ownerUserId !== c.userId) continue;

    const googleUpdatedAt = event.updated ? new Date(event.updated) : new Date(0);
    const newerThanLastSync = !link.lastGoogleUpdatedAt || googleUpdatedAt > link.lastGoogleUpdatedAt;
    if (!newerThanLastSync) continue;
    if (link.lastCentralVersion !== null && row.meeting.version !== link.lastCentralVersion) {
      const state = await syncMeetingToGoogle(c.scope, meetingId, c.userId);
      if (state === "error") result.errors += 1;
      else result.updatedInGoogle += 1;
      continue;
    }

    if (event.status === "cancelled") {
      if (row.meeting.status === "completed") {
        await saveLink(c.scope, meetingId, c.userId, {
          eventId: event.id, syncStatus: "conflict",
          syncError: "O encontro já foi concluído na Central e não será desfeito.",
          lastSyncedAt: new Date(), lastGoogleUpdatedAt: googleUpdatedAt,
          lastCentralVersion: row.meeting.version,
        });
        result.conflicts += 1;
        continue;
      }
      if (row.meeting.status !== "cancelled") {
        await db.transaction(async (tx) => {
          const [current] = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.id, meetingId)));
          if (!current || current.version !== row.meeting.version) return;
          await tx.update(meetings).set({ status: "cancelled", version: sql`${meetings.version} + 1` })
            .where(and(eq(meetings.scope, c.scope), eq(meetings.id, meetingId), eq(meetings.version, current.version)));
          await syncCircleSessionSchedulingTasks(tx, c, current.participantId);
          await audit(tx, c, { title: "Encontro cancelado pelo Google Agenda", kind: "meeting", participantId: current.participantId, visibility: "shared", description: current.title, previous: current });
        });
        result.cancellations += 1;
      }
      const [current] = await db.select({ version: meetings.version }).from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.id, meetingId)));
      await saveLink(c.scope, meetingId, c.userId, {
        eventId: event.id, syncStatus: "synced", syncError: "",
        lastSyncedAt: new Date(), lastGoogleUpdatedAt: googleUpdatedAt,
        lastCentralVersion: current?.version ?? row.meeting.version,
      });
      continue;
    }

    const startsAt = eventStart(event);
    const duration = startsAt ? eventDuration(event, startsAt) : null;
    const title = event.summary?.trim();
    if (!startsAt || !duration || !title) {
      await saveLink(c.scope, meetingId, c.userId, {
        eventId: event.id, syncStatus: "error",
        syncError: "O evento do Google precisa ter título, data e duração de 10 a 480 minutos.",
        lastGoogleUpdatedAt: googleUpdatedAt,
      });
      result.errors += 1;
      continue;
    }

    const changed = row.meeting.startsAt.getTime() !== startsAt.getTime()
      || row.meeting.duration !== duration
      || row.meeting.title !== title;
    if (changed) {
      const [updated] = await db.transaction(async (tx) => {
        const [current] = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.id, meetingId)));
        if (!current || current.version !== row.meeting.version) return [null] as const;
        const [saved] = await tx.update(meetings).set({
          title, startsAt, duration, version: sql`${meetings.version} + 1`,
        }).where(and(eq(meetings.scope, c.scope), eq(meetings.id, meetingId), eq(meetings.version, current.version))).returning();
        if (!saved) return [null] as const;
        await syncCircleSessionSchedulingTasks(tx, c, current.participantId);
        await audit(tx, c, { title: "Encontro atualizado pelo Google Agenda", kind: "meeting", participantId: current.participantId, visibility: "shared", description: title, previous: current });
        return [saved] as const;
      });
      if (!updated) {
        result.conflicts += 1;
        continue;
      }
      result.updatedFromGoogle += 1;
    }
    const [current] = await db.select({ version: meetings.version }).from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.id, meetingId)));
    await saveLink(c.scope, meetingId, c.userId, {
      eventId: event.id, syncStatus: "synced", syncError: "",
      lastSyncedAt: new Date(), lastGoogleUpdatedAt: googleUpdatedAt,
      lastCentralVersion: current?.version ?? row.meeting.version,
    });
  }

  const ownedMeetings = await db.select({
    id: meetings.id, status: meetings.status, startsAt: meetings.startsAt, version: meetings.version,
  }).from(meetings).where(and(
    eq(meetings.scope, c.scope),
    eq(meetings.calendarOwnerId, c.userId),
  )).orderBy(asc(meetings.startsAt));
  for (const meeting of ownedMeetings) {
    const before = await linkFor(c.scope, meeting.id);
    const ownedMeeting = await meetingWithEmail(c.scope, meeting.id);
    if (!ownedMeeting || !canSeePerson(c, ownedMeeting.meeting.participantId)) continue;
    const isUpcomingActive = ["scheduled", "rescheduled"].includes(meeting.status) && meeting.startsAt >= new Date();
    const shouldSync = before
      ? before.syncStatus !== "synced" || before.lastCentralVersion !== meeting.version
      : isUpcomingActive;
    if (!shouldSync) continue;
    const state = await syncMeetingToGoogle(c.scope, meeting.id, c.userId);
    if (state === "error") result.errors += 1;
    else if (state === "synced") {
      if (before?.eventId) result.updatedInGoogle += 1;
      else result.createdInGoogle += 1;
    }
  }

  const lastSyncedAt = new Date();
  await db.update(connections).set({ lastSyncedAt, updatedAt: lastSyncedAt })
    .where(and(eq(connections.scope, c.scope), eq(connections.userId, c.userId)));
  result.lastSyncedAt = lastSyncedAt.toISOString();
  return result;
}

export async function googleCalendarStatus(c: Context) {
  const connection = await connectionFor(c.scope, c.userId);
  const rows = await db.select().from(links).where(and(eq(links.scope, c.scope), eq(links.ownerUserId, c.userId)));
  const ownedMeetings = await db.select({ id: meetings.id, participantId: meetings.participantId }).from(meetings).where(and(
    eq(meetings.scope, c.scope), eq(meetings.calendarOwnerId, c.userId),
  ));
  const visibleOwnedMeetings = ownedMeetings.filter((meeting) => canSeePerson(c, meeting.participantId));
  const visibleMeetingIds = new Set(visibleOwnedMeetings.map((meeting) => meeting.id));
  const visibleLinks = rows.filter((row) => visibleMeetingIds.has(row.meetingId));
  const linkedIds = new Set(visibleLinks.map((row) => row.meetingId));
  const last = visibleLinks.filter((row) => row.lastSyncedAt).sort((a, b) => b.lastSyncedAt!.getTime() - a.lastSyncedAt!.getTime())[0];
  return {
    configured: !c.demo && googleCalendarConfigured(),
    connected: Boolean(connection),
    email: connection?.email ?? null,
    lastSyncedAt: connection?.lastSyncedAt?.toISOString() ?? last?.lastSyncedAt?.toISOString() ?? null,
    pendingMeetings: visibleOwnedMeetings.filter((meeting) => !linkedIds.has(meeting.id)).length
      + visibleLinks.filter((row) => row.syncStatus === "pending").length,
    failedMeetings: visibleLinks.filter((row) => row.syncStatus === "error" || row.syncStatus === "conflict").length,
  };
}

export async function disconnectGoogleCalendar(scope: string, userId: string) {
  const [connection] = await db.select().from(connections).where(and(eq(connections.scope, scope), eq(connections.userId, userId)));
  if (!connection) return;
  await revokeGoogleRefreshToken(connection.refreshTokenCiphertext);
  await db.update(links).set({
    syncStatus: "pending",
    syncError: "Conta desconectada; reconecte para continuar sincronizando.",
    updatedAt: new Date(),
  }).where(and(eq(links.scope, scope), eq(links.ownerUserId, userId)));
  await db.delete(connections).where(and(eq(connections.scope, scope), eq(connections.userId, userId)));
}
