import { cacheKey, createCache } from "../core/cache.js";
import type { HttpClient } from "../core/http.js";
import { looksAdult, parseReleaseName, queryMatches } from "../core/title.js";
import type { Candidate, Config, DebridId, Logger, SearchQuery } from "../core/types.js";
import { buildMagnet, normalizeHash } from "../core/util.js";
import { createDebridProviders } from "./index.js";
import { providerLabel, type LibraryItem } from "./types.js";

/**
 * Stream-time search over the user's own debrid libraries. Only active when the library catalog
 * is enabled (`library: true`); listings are read-only and cached per account for a few minutes.
 * Matching releases enter the normal stream list with `cachedBy` set to the provider that holds
 * them, so they show the cached badge and play from that account first.
 */

interface LibraryEntry {
  provider: DebridId;
  item: LibraryItem;
}

const listCache = createCache<LibraryEntry[]>({ max: 500, ttlMs: 5 * 60_000 });
const MAX_ITEMS = 400;

export interface LibrarySearchContext {
  http: HttpClient;
  logger: Logger;
  baseUrl: string;
  signal?: AbortSignal;
}

async function entries(config: Config, ctx: LibrarySearchContext): Promise<LibraryEntry[]> {
  const providers = createDebridProviders(config).filter((provider) => provider.library);
  if (!providers.length) return [];
  const account = cacheKey(["library-search", ...providers.map((p) => `${p.id}:${config.debrid[p.id] ?? ""}`)]);
  return listCache.getOrSet(account, 5 * 60_000, async () => {
    const settled = await Promise.allSettled(
      providers.map(async (provider) => {
        const signal = ctx.signal
          ? AbortSignal.any([ctx.signal, AbortSignal.timeout(8_000)])
          : AbortSignal.timeout(8_000);
        const items = await (provider.library as NonNullable<typeof provider.library>)({
          http: ctx.http,
          logger: ctx.logger,
          key: config.debrid[provider.id] ?? "",
          baseUrl: ctx.baseUrl,
          signal,
        });
        return items.map((item) => ({ provider: provider.id, item }));
      }),
    );
    const out: LibraryEntry[] = [];
    const seen = new Set<string>();
    for (const result of settled) {
      if (result.status !== "fulfilled") {
        ctx.logger.debug({ err: String(result.reason) }, "debrid library search failed");
        continue;
      }
      for (const entry of result.value) {
        const hash = entry.item.hash ? normalizeHash(entry.item.hash) : undefined;
        if (!hash) continue;
        const key = `${entry.provider}:${hash}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(entry);
        if (out.length >= MAX_ITEMS) return out;
      }
    }
    return out;
  });
}

export async function libraryCandidates(
  config: Config,
  query: SearchQuery,
  ctx: LibrarySearchContext,
): Promise<Candidate[]> {
  if (config.library !== true || !query.title.trim()) return [];
  const available = await entries(config, ctx);
  if (!available.length) return [];
  const byHash = new Map<string, Candidate>();
  const titleBases = [query.title, ...(query.altTitles ?? [])].filter((value) => value.trim());
  for (const { provider, item } of available) {
    if (!query.adult && !query.includeAdult && looksAdult(item.name)) continue;
    if (!titleBases.some((base) => queryMatches(base, [item.name]))) continue;
    const hash = item.hash ? normalizeHash(item.hash) : undefined;
    if (!hash) continue;
    const existing = byHash.get(hash);
    const label = `${providerLabel(provider)} library`;
    if (existing) {
      existing.cachedBy = [...new Set([...(existing.cachedBy ?? []), provider])];
      if (!existing.sourceLabel.includes(label)) existing.sourceLabel = `${existing.sourceLabel}, ${label}`;
      continue;
    }
    byHash.set(hash, {
      key: `t:${hash}`,
      title: item.name,
      parsed: parseReleaseName(item.name),
      protocol: "torrent",
      sourceId: "library",
      sourceLabel: label,
      infoHash: hash,
      magnet: buildMagnet(hash, item.name),
      cachedBy: [provider],
      ...(query.adult ? { adult: true } : {}),
    });
  }
  return [...byHash.values()];
}

export function resetLibrarySearchCacheForTests(): void {
  listCache.clear();
}
