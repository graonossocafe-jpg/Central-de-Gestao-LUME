/**
 * Buscador da ligação (decisão 015): o Parallel, chamado só pelo servidor, por um de dois caminhos.
 *   COMPOSIO_API_KEY     pelo Composio (preferido). O projeto precisa estar com "Instant Toolkits" ligado.
 *   LUME_SEARCH_API_KEY  direto no Parallel, se um dia o Composio deixar de compensar.
 * Sem nenhuma das duas, ou se falharem, quem pesquisa é a OpenAI (lua-web-search.ts).
 * Trocar de buscador é trocar este arquivo: o resto da Lua só conhece `searchServices`.
 */
import { z } from "zod";

export const SEARCH_MODEL = "parallel-fast";
const TIMEOUT_MS = 8_000;
const MAX_PAGES = 5;
const MAX_CHARS = 6_000;

export type SearchPage = { title: string; url: string; date: string | null; text: string };
export type SearchInput = { objective: string; keywords: string };
export type SearchService = {
  provider: "composio" | "parallel";
  search: (input: SearchInput, signal?: AbortSignal) => Promise<SearchPage[]>;
};

const pagesSchema = z.object({
  results: z.array(z.object({
    url: z.string(),
    title: z.string().nullish(),
    publish_date: z.string().nullish(),
    excerpts: z.array(z.string()).nullish(),
  })),
});
const composioSchema = z.object({ successful: z.literal(true), data: pagesSchema });

/** Why a search failed, by code only: never the question. */
export class SearchServiceError extends Error {
  constructor(public readonly reason: string) {
    super("Search service unavailable");
  }
}

/** The service's own error code ("ManagedCredential_NotEnabled"). Its message is left out: it could repeat the question. */
function codeOf(raw: unknown): string {
  const body = raw as { slug?: unknown; error?: { slug?: unknown } } | null;
  const slug = body?.error?.slug ?? body?.slug;
  return typeof slug === "string" && /^[A-Za-z0-9_]{1,60}$/.test(slug) ? slug : "";
}

const request = ({ objective, keywords }: SearchInput) => ({
  objective,
  search_queries: [keywords],
  mode: "fast",
  max_chars_total: MAX_CHARS,
  advanced_settings: { location: "br", max_results: MAX_PAGES },
});

async function post(url: string, key: string, body: unknown, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "x-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      const code = codeOf(await response.json().catch(() => null));
      throw new SearchServiceError([`status_${response.status}`, code].filter(Boolean).join("_"));
    }
    return await response.json();
  } catch (error) {
    if (error instanceof SearchServiceError) throw error;
    throw new SearchServiceError(timeout.aborted ? "timeout" : "connection");
  }
}

function pagesFrom(value: z.infer<typeof pagesSchema> | undefined): SearchPage[] {
  if (!value) throw new SearchServiceError("invalid_response");
  let room = MAX_CHARS;
  return value.results.slice(0, MAX_PAGES).flatMap((page) => {
    const text = (page.excerpts ?? []).join("\n").trim().slice(0, room);
    room -= text.length;
    return text ? [{ title: (page.title ?? "").slice(0, 200), url: page.url, date: page.publish_date ?? null, text }] : [];
  });
}

/** The configured services, in the order they are tried. */
export function searchServices(env: NodeJS.ProcessEnv = process.env): SearchService[] {
  const services: SearchService[] = [];
  const composio = env.COMPOSIO_API_KEY?.trim();
  if (composio) services.push({
    provider: "composio",
    search: async (input, signal) => {
      // One fixed user for everyone: Composio never learns who asked.
      const raw = await post("https://backend.composio.dev/api/v3.1/tools/execute/PARALLEL_SEARCH_WEB", composio, {
        user_id: "lume-lua", connected_account_id: "instant_account", arguments: request(input),
      }, signal);
      const answer = composioSchema.safeParse(raw).data;
      if (!answer) throw new SearchServiceError(codeOf(raw) || "refused");
      return pagesFrom(answer.data);
    },
  });
  const parallel = env.LUME_SEARCH_API_KEY?.trim();
  if (parallel) services.push({
    provider: "parallel",
    search: async (input, signal) => pagesFrom(pagesSchema.safeParse(await post("https://api.parallel.ai/v1/search", parallel, request(input), signal)).data),
  });
  return services;
}
