import { createCache } from "../core/cache.js";
import { resolveFilters, resolvePlayback } from "../core/config.js";
import type { HttpClient } from "../core/http.js";
import { shortHash } from "../core/tokens.js";
import type { Candidate, Config, Logger } from "../core/types.js";
import { createDebridProviders } from "./index.js";
import { supportsCandidate, type DebridProvider } from "./types.js";

/**
 * Auto-cache: when a search turns up releases the user's debrid account does not have yet, hand the
 * best few to the account in the background. The next search (and the next episode) then finds them
 * cached, which is what makes "cached first" actually pay off.
 *
 * Deliberately conservative: a handful per search, once per release, never when the user asked for
 * cached results only, and never for a protocol the provider cannot fetch.
 */

export interface WarmContext {
  http: HttpClient;
  logger: Logger;
  baseUrl: string;
  clientIp?: string;
  signal?: AbortSignal;
}

const MAX_CONCURRENT = 2;
let running = 0;
const queue: Array<() => Promise<void>> = [];
const recent = createCache<true>({ max: 4000, ttlMs: 6 * 60 * 60_000 });

function pump(): void {
  while (running < MAX_CONCURRENT && queue.length) {
    const job = queue.shift();
    if (!job) break;
    running += 1;
    void job().finally(() => {
      running -= 1;
      pump();
    });
  }
}

function providerFor(candidate: Candidate, providers: DebridProvider[]): DebridProvider | undefined {
  return providers.find((provider) => provider.warm && supportsCandidate(provider, candidate));
}

function releaseKey(candidate: Candidate): string {
  return (candidate.infoHash ?? candidate.nzbUrl ?? candidate.key).toLowerCase();
}

/** "provider:account:release": one user's warm never hides another user's on a shared server. */
function warmKey(provider: DebridProvider, config: Config, candidate: Candidate): string {
  const account = shortHash(config.debrid[provider.id] ?? "", 12);
  return `${provider.id}:${account}:${releaseKey(candidate)}`;
}

/**
 * Queue the best uncached torrents for caching and return how many were queued. Candidate objects
 * are marked `warming` so the stream list can say so.
 */
export function scheduleWarmCache(
  config: Config,
  candidates: Candidate[],
  ctx: WarmContext,
  limitOverride?: number,
): number {
  const playback = resolvePlayback(config);
  if (playback.autoCache === false) return 0;
  if (resolveFilters(config).requireCached) return 0;
  const limit = Math.max(0, Math.min(10, limitOverride ?? playback.autoCacheLimit));
  if (!limit) return 0;
  const providers = createDebridProviders(config).filter((provider) => Boolean(config.debrid[provider.id]));
  if (!providers.length) return 0;

  let queued = 0;
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (queued >= limit) break;
    if (candidate.protocol !== "torrent" || candidate.cachedBy?.length || !candidate.infoHash) continue;
    const provider = providerFor(candidate, providers);
    if (!provider?.warm) continue;
    const key = warmKey(provider, config, candidate);
    if (seen.has(key) || recent.get(key)) continue;
    seen.add(key);
    recent.set(key, true);
    candidate.warming = true;
    queued += 1;
    queue.push(() => runWarm(provider, candidate, config, ctx));
    pump();
  }
  return queued;
}

async function runWarm(
  provider: DebridProvider,
  candidate: Candidate,
  config: Config,
  ctx: WarmContext,
): Promise<void> {
  try {
    await provider.warm?.(candidate, {
      http: ctx.http,
      logger: ctx.logger,
      key: config.debrid[provider.id] ?? "",
      baseUrl: ctx.baseUrl,
      signal: AbortSignal.timeout(45_000),
      ...(ctx.clientIp ? { clientIp: ctx.clientIp } : {}),
    });
  } catch (error) {
    ctx.logger.debug(
      { provider: provider.id, title: candidate.title.slice(0, 80), err: String(error) },
      "auto-cache failed",
    );
  }
}

export function resetWarmCacheForTests(): void {
  recent.clear();
  running = 0;
}
