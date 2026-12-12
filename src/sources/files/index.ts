import type { Candidate, Config, SearchQuery } from "../../core/types.js";
import type { HttpClient } from "../../core/http.js";
import type { Source, SourceContext } from "../types.js";
import { createRssSource } from "./rss.js";
import { pornddSource } from "./porndd.js";
import { smgSource } from "./smg.js";

export function filesEnabled(config: Config): boolean {
  return config.files?.enabled !== false;
}

export function hasFileSources(config: Config): boolean {
  if (!filesEnabled(config)) return false;
  return (
    config.files?.porndd !== false ||
    config.files?.smg !== false ||
    Boolean(config.files?.feeds?.length)
  );
}

/** File-sharing forums, adult RSS feeds and file-hoster sources for this config. */
export function fileSources(config: Config): Source[] {
  if (!filesEnabled(config)) return [];
  const sources: Source[] = [];
  if (config.files?.porndd !== false) sources.push(pornddSource);
  if (config.files?.smg !== false) sources.push(smgSource);
  for (const feed of config.files?.feeds ?? []) sources.push(createRssSource(feed));
  return sources;
}

export interface FileSearchContext {
  http: HttpClient;
  logger: SourceContext["logger"];
  baseUrl: string;
  signal?: AbortSignal;
}

/**
 * Search only the file-host sources. Used by the dedicated `/files` tool and the
 * `quantum-files` catalog so users get file links without torrents/noise.
 */
const HOSTER_PRIORITY: Record<string, number> = {
  filejoker: 0,
  keep2share: 1,
  tezfiles: 2,
  gofile: 3,
  bunkr: 4,
  turbo: 5,
  porndd: 6,
};

export async function searchFiles(
  config: Config,
  query: SearchQuery,
  ctx: FileSearchContext,
  limit = 30,
): Promise<Candidate[]> {
  const sources = fileSources(config).filter((source) => source.supports(query));
  if (!sources.length) return [];
  const sourceCtx: SourceContext = {
    config,
    http: ctx.http,
    logger: ctx.logger,
    baseUrl: ctx.baseUrl,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  };
  const settled = await Promise.allSettled(
    sources.map((source) => source.search(query, sourceCtx, Math.min(40, limit))),
  );
  const seen = new Set<string>();
  const out: Candidate[] = [];
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    for (const candidate of result.value) {
      if (seen.has(candidate.key)) continue;
      seen.add(candidate.key);
      out.push(candidate);
    }
  }
  // FileJoker first, then the other premium hosts, then keyless sources.
  out.sort((a, b) => {
    const rankA = HOSTER_PRIORITY[a.hoster ?? "generic"] ?? 9;
    const rankB = HOSTER_PRIORITY[b.hoster ?? "generic"] ?? 9;
    return rankA - rankB;
  });
  return out.slice(0, limit);
}

export { pornddRecent } from "./porndd.js";
export { createRssSource, itemCandidates, parseFeed } from "./rss.js";
