import { type ContentMode, entriesForMode, isSafeCandidate } from "./safety.js";
import { isBlockedContent } from "./blocklist.js";
import type { Candidate, Config, SearchQuery } from "../../core/types.js";
import type { HttpClient } from "../../core/http.js";
import type { Source, SourceContext } from "../types.js";
import { parseReleaseName } from "../../core/title.js";
import { createRssSource } from "./rss.js";
import { pornddSource } from "./porndd.js";
import { smgSource } from "./smg.js";
import { loadFileIndex, normalizeFileUrl, searchFileIndex, type FileIndexEntry } from "./index-store.js";

export function filesEnabled(config: Config): boolean {
  return config.files?.enabled !== false;
}

export function hasFileSources(config: Config): boolean {
  if (!filesEnabled(config)) return false;
  return config.files?.porndd !== false || config.files?.smg !== false || Boolean(config.files?.feeds?.length);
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
  rapidgator: 6,
  nitroflare: 7,
  ddownload: 8,
  "1fichier": 9,
  katfile: 10,
  turbobit: 11,
  mediafire: 12,
  porndd: 13,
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
      if (seen.has(candidate.key) || isBlockedContent(candidate.title, candidate.sourceLabel, candidate.webUrl))
        continue;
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
export { type ContentMode, isSafeCandidate, safeIndexEntries } from "./safety.js";
export { createRssSource, itemCandidates, parseFeed } from "./rss.js";

let cachedIndex: { at: number; entries: FileIndexEntry[] } | undefined;
const INDEX_CACHE_MS = 60_000;

async function currentIndexEntries(): Promise<FileIndexEntry[]> {
  if (cachedIndex && Date.now() - cachedIndex.at < INDEX_CACHE_MS) return cachedIndex.entries;
  const state = await loadFileIndex();
  cachedIndex = { at: Date.now(), entries: state.entries };
  return state.entries;
}

function entryToCandidate(entry: FileIndexEntry): Candidate {
  return {
    key: `web:${entry.url}`,
    title: entry.title,
    parsed: parseReleaseName(entry.title),
    protocol: "web",
    sourceId: "index",
    sourceLabel: "Index",
    webUrl: entry.url,
    hoster: entry.hoster,
    webExtractor: entry.hoster,
    ...(entry.image ? { poster: entry.image } : {}),
  };
}

/** Newest indexed links, for the "New files" catalog. Safe unless `mode` is "adult". */
export async function indexedRecent(limit = 30, mode: ContentMode = "safe"): Promise<Candidate[]> {
  try {
    const entries = entriesForMode(await currentIndexEntries(), mode);
    return entries
      .slice()
      .sort((a, b) => b.addedAt - a.addedAt)
      .slice(0, Math.max(1, Math.min(100, limit)))
      .map(entryToCandidate);
  } catch {
    return [];
  }
}

/**
 * Live file-host search merged with the local index. The index supplies
 * FileJoker links instantly; live sources add anything newer.
 */
export async function searchFilesWithIndex(
  config: Config,
  query: SearchQuery,
  ctx: FileSearchContext,
  limit = 30,
): Promise<Candidate[]> {
  const adult = query.adult === true;
  const live = (await searchFiles(config, query, ctx, limit)).filter((c) => adult || isSafeCandidate(c));
  let indexed: Candidate[] = [];
  try {
    const entries = entriesForMode(await currentIndexEntries(), adult ? "adult" : "safe");
    indexed = searchFileIndex(entries, query.title, { limit, minCoverage: 0.5 }).map(entryToCandidate);
  } catch {
    indexed = [];
  }
  const seen = new Set<string>();
  for (const candidate of live) {
    if (!candidate.webUrl) continue;
    const url = normalizeFileUrl(candidate.webUrl);
    if (url) seen.add(url);
  }
  const merged = [
    ...indexed.filter((candidate) => {
      const url = candidate.webUrl ? normalizeFileUrl(candidate.webUrl) : undefined;
      return Boolean(url) && !seen.has(url as string);
    }),
    ...live,
  ];
  merged.sort((a, b) => {
    const rankA = HOSTER_PRIORITY[a.hoster ?? "generic"] ?? 9;
    const rankB = HOSTER_PRIORITY[b.hoster ?? "generic"] ?? 9;
    return rankA - rankB;
  });
  return merged.slice(0, limit);
}
