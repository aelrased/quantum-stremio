import { configuredDebrids } from "../core/config.js";
import type {
  Candidate,
  Config,
  DebridId,
  Logger,
  ResolvedLink,
  SearchQuery,
} from "../core/types.js";
import { uniqueBy } from "../core/util.js";
import { allDebridProvider } from "./alldebrid.js";
import { debridLinkProvider } from "./debridlink.js";
import { offcloudProvider } from "./offcloud.js";
import { realDebridProvider } from "./realdebrid.js";
import { torboxProvider } from "./torbox.js";
import { supportsCandidate, type DebridContext, type DebridProvider } from "./types.js";

const PROVIDERS: Record<DebridId, DebridProvider> = {
  realdebrid: realDebridProvider,
  torbox: torboxProvider,
  alldebrid: allDebridProvider,
  debridlink: debridLinkProvider,
  offcloud: offcloudProvider,
};

export function createDebridProviders(config: Config): DebridProvider[] {
  return configuredDebrids(config)
    .map((id) => PROVIDERS[id])
    .filter((provider): provider is DebridProvider => Boolean(provider));
}

export function providerFor(id: DebridId): DebridProvider {
  return PROVIDERS[id];
}

export interface CacheCheckOptions {
  timeoutMs: number;
  clientIp?: string;
  baseUrl: string;
  signal?: AbortSignal;
}

export async function checkCachedForCandidates(
  candidates: Candidate[],
  providers: DebridProvider[],
  config: Config,
  ctx: DebridContext,
  timeoutMs: number,
): Promise<void> {
  const hashes = uniqueBy(
    candidates
      .filter((candidate) => candidate.protocol === "torrent" && candidate.infoHash)
      .map((candidate) => candidate.infoHash as string),
    (hash) => hash,
  );
  if (!hashes.length) return;
  const eligible = providers.filter((provider) => provider.supportsCacheCheck && provider.supportsTorrent);
  if (!eligible.length) return;

  const results = await Promise.allSettled(
    eligible.map(async (provider) => {
      const key = config.debrid[provider.id];
      if (!key) return { id: provider.id, map: new Map() };
      const signal = ctx.signal
        ? AbortSignal.any([ctx.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      const map = await provider.checkCached(hashes, { ...ctx, key, signal });
      return { id: provider.id, map };
    }),
  );

  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const [hash, cached] of result.value.map) {
      if (!cached.cached) continue;
      for (const candidate of candidates) {
        if (candidate.infoHash?.toLowerCase() !== hash.toLowerCase()) continue;
        candidate.cachedBy = [...new Set([...(candidate.cachedBy ?? []), result.value.id])];
      }
    }
  }
}

/** The provider order used for a stream: cached providers first, then config order. */
export function providerChain(candidate: Candidate, providers: DebridProvider[]): DebridId[] {
  const eligible = providers.filter((provider) => supportsCandidate(provider, candidate));
  const cached = new Set(candidate.cachedBy ?? []);
  return [
    ...eligible.filter((provider) => cached.has(provider.id)).map((provider) => provider.id),
    ...eligible.filter((provider) => !cached.has(provider.id)).map((provider) => provider.id),
  ];
}

export async function resolveWithFallback(
  config: Config,
  candidate: Candidate,
  query: SearchQuery,
  chain: DebridId[],
  ctx: DebridContext,
  timeoutMs: number,
): Promise<ResolvedLink> {
  if (!chain.length) throw new Error("No debrid provider supports this result");
  const deadline = Date.now() + Math.max(5_000, timeoutMs);
  let lastError: unknown;
  for (const id of chain) {
    const remaining = deadline - Date.now();
    if (remaining <= 1_000) break;
    const provider = PROVIDERS[id];
    const key = config.debrid[id];
    if (!provider || !key) continue;
    try {
      const resolved = await provider.resolve(candidate, query, { ...ctx, key }, {
        timeoutMs: Math.min(remaining, 65_000),
      });
      return resolved;
    } catch (error) {
      lastError = error;
      ctx.logger.warn(
        {
          provider: id,
          candidate: candidate.title.slice(0, 100),
          err: error instanceof Error ? error.message : String(error),
        },
        "debrid resolve failed",
      );
    }
  }
  throw lastError instanceof Error ? lastError : new Error("All debrid providers failed");
}

export type { DebridProvider, DebridContext };
export { providerBadge, providerLabel, supportsCandidate } from "./types.js";
