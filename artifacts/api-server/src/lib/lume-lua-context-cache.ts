import { randomUUID } from "node:crypto";

type LuaTodayContextCacheEntry = {
  contextId: string;
  value: {
    date: string;
    tasks: Array<{ title: string; date: string; time: string | null }>;
    tomorrowTasks: Array<{ title: string; time: string | null }>;
    appointments: Array<{ title: string; startsAt: string; endsAt: string }>;
    nextSession: { title: string; startsAt: string; mentor: string | null } | null;
  };
  expiresAt: number;
};

const TTL_MS = 60_000;
const MAX_ENTRIES = 1_000;
const byActor = new Map<string, LuaTodayContextCacheEntry>();

function actorKey(scope: string, userId: string) {
  return `${scope}:${userId}`;
}

export function getCachedLuaTodayContext(scope: string, userId: string, contextId?: string) {
  const key = actorKey(scope, userId);
  const entry = byActor.get(key);
  if (!entry || entry.expiresAt <= Date.now() || (contextId && entry.contextId !== contextId)) {
    byActor.delete(key);
    return null;
  }
  return entry;
}

export function cacheLuaTodayContext(
  scope: string,
  userId: string,
  value: LuaTodayContextCacheEntry["value"],
) {
  if (byActor.size >= MAX_ENTRIES) {
    for (const [key, entry] of byActor) {
      if (entry.expiresAt <= Date.now()) byActor.delete(key);
    }
    while (byActor.size >= MAX_ENTRIES) byActor.delete(byActor.keys().next().value!);
  }
  const entry = { contextId: randomUUID(), value, expiresAt: Date.now() + TTL_MS };
  byActor.set(actorKey(scope, userId), entry);
  return entry;
}

export function invalidateLuaTodayContext(scope: string, userId: string) {
  byActor.delete(actorKey(scope, userId));
}
