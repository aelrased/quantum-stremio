import { createHash } from "node:crypto";
import { createCache } from "../core/cache.js";
import { resolvePlayback } from "../core/config.js";
import type { HttpClient } from "../core/http.js";
import type { Candidate, Config, Logger, SearchQuery } from "../core/types.js";
import { createDebridProviders, providerChain, resolveWithFallback } from "../debrid/index.js";
import type { DebridProvider } from "../debrid/types.js";
import { fetchCinemetaMeta } from "../meta/cinemeta.js";
import { runSearch } from "./search.js";

/**
 * Get the next episode ready.
 *
 * When an episode starts playing, look up the next one, pick the release Quantum would list first
 * (a torrent, or an NZB on services that take Usenet) and, if no debrid service has it cached yet,
 * add it to the user's debrid account so it is ready
 * by the time the current episode ends. Runs in the background after the play redirect; failures
 * are logged at debug level and never affect playback. Each episode is prefetched at most once per
 * account every few hours.
 */

export type PrefetchOutcome = "skipped" | "none" | "cached" | "started";

export interface PrefetchDeps {
  http: HttpClient;
  logger: Logger;
  baseUrl: string;
  clientIp?: string;
}

const seen = createCache<true>({ max: 5_000, ttlMs: 6 * 60 * 60_000 });
/** Budget for adding the torrent; the debrid service keeps downloading after we stop waiting. */
const ADD_BUDGET_MS = 12_000;

function accountKey(config: Config): string {
  return createHash("sha256")
    .update(JSON.stringify(Object.values(config.debrid).sort()))
    .digest("hex")
    .slice(0, 16);
}

/** The episode after (season, episode) in Cinemeta's list, skipping specials and unreleased ones. */
export function nextEpisode(
  videos: Array<{ season?: number; episode?: number; released?: string }>,
  season: number,
  episode: number,
  now = Date.now(),
): { season: number; episode: number } | undefined {
  const after = videos
    .filter((v): v is { season: number; episode: number; released?: string } => {
      if (typeof v.season !== "number" || typeof v.episode !== "number" || v.season < 1) return false;
      if (v.season < season || (v.season === season && v.episode <= episode)) return false;
      const released = v.released ? Date.parse(v.released) : Number.NaN;
      return Number.isNaN(released) || released <= now;
    })
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
  const next = after[0];
  return next ? { season: next.season, episode: next.episode } : undefined;
}

/** The release Quantum would list first among those one of the user's services can fetch. */
export function choosePrefetch(candidates: Candidate[], providers: DebridProvider[]): Candidate | undefined {
  return candidates.find(
    (candidate) =>
      (candidate.protocol === "torrent" || candidate.protocol === "nzb") &&
      providerChain(candidate, providers).length > 0,
  );
}

export async function prefetchNextEpisode(
  config: Config,
  query: SearchQuery,
  deps: PrefetchDeps,
): Promise<PrefetchOutcome> {
  if (query.type !== "series" || query.season === undefined || query.episode === undefined) return "skipped";
  if (!query.imdbId || query.adult || !resolvePlayback(config).prefetchNext) return "skipped";
  // Torrents everywhere; Usenet (NZB) too on services that take it (TorBox, Offcloud).
  const providers = createDebridProviders(config).filter(
    (provider) => provider.supportsTorrent || provider.supportsUsenet,
  );
  if (!providers.length) return "skipped";
  const key = `${accountKey(config)}|${query.imdbId}|${query.season}|${query.episode}`;
  if (seen.get(key)) return "skipped";
  seen.set(key, true);

  const meta = await fetchCinemetaMeta(deps.http, "series", query.imdbId);
  const next = nextEpisode(meta?.videos ?? [], query.season, query.episode);
  if (!next) return "none";
  const nextQuery: SearchQuery = { ...query, ...next };
  const ctx = {
    http: deps.http,
    logger: deps.logger,
    baseUrl: deps.baseUrl,
    ...(deps.clientIp ? { clientIp: deps.clientIp } : {}),
  };
  const candidates = await runSearch(config, nextQuery, ctx);
  const best = choosePrefetch(candidates, providers);
  if (!best) return "none";
  if (best.cachedBy?.length) return "cached";
  const chain = providerChain(best, providers);
  // Timing out here is the normal case, so keep the provider's failure warnings at debug level.
  const quiet: Logger = {
    debug: (obj, msg) => deps.logger.debug(obj, msg),
    info: (obj, msg) => deps.logger.debug(obj, msg),
    warn: (obj, msg) => deps.logger.debug(obj, msg),
    error: (obj, msg) => deps.logger.error(obj, msg),
    child: () => quiet,
  };
  try {
    await resolveWithFallback(config, best, nextQuery, chain, { ...ctx, logger: quiet, key: "" }, ADD_BUDGET_MS);
  } catch {
    // Expected for an uncached torrent: it was added and keeps downloading after we stop waiting.
  }
  deps.logger.debug({ title: query.title, ...next }, "next episode prefetch started");
  return "started";
}

/** Test hook. */
export function resetPrefetchForTests(): void {
  seen.clear();
}
