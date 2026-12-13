import { cacheKey, createCache } from "../core/cache.js";
import type { HttpClient } from "../core/http.js";
import { parseReleaseName } from "../core/title.js";
import type { AddonMeta, Candidate, Config, Logger, MediaType } from "../core/types.js";
import { buildMagnet, normalizeHash } from "../core/util.js";
import { createDebridProviders } from "../debrid/index.js";
import type { LibraryItem } from "../debrid/types.js";
import { findTitle, posterQueryFor } from "../server/posters.js";
import { packReleaseMeta } from "./ids.js";

/**
 * "Your debrid library": finished downloads in the user's own debrid accounts as Stremio rows.
 *
 * Opt-in (`library: true`), read-only, and only ever from the keys in the user's own link. Each
 * release name is matched to its film or show through Cinemeta, so the row shows real posters
 * and opens the title's page (where the cached copy plays first). Releases that don't match a
 * title still appear in the movie row as playable releases.
 */

const MAX_ITEMS = 60;
const listCache = createCache<LibraryItem[]>({ max: 500, ttlMs: 5 * 60_000 });

async function libraryItems(config: Config, http: HttpClient, logger: Logger, baseUrl: string): Promise<LibraryItem[]> {
  const providers = createDebridProviders(config).filter((provider) => provider.library);
  const account = cacheKey(["library", ...providers.map((p) => `${p.id}:${config.debrid[p.id] ?? ""}`)]);
  return listCache.getOrSet(account, 5 * 60_000, async () => {
    const settled = await Promise.allSettled(
      providers.map((provider) =>
        (provider.library as NonNullable<typeof provider.library>)({
          http,
          logger,
          key: config.debrid[provider.id] ?? "",
          baseUrl,
        }),
      ),
    );
    const seen = new Set<string>();
    const out: LibraryItem[] = [];
    for (const result of settled) {
      if (result.status !== "fulfilled") {
        logger.debug({ err: String(result.reason) }, "debrid library failed");
        continue;
      }
      for (const item of result.value) {
        const id = item.hash ?? item.name.toLowerCase();
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(item);
      }
    }
    return out.slice(0, MAX_ITEMS);
  });
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i] as T);
      }
    }),
  );
  return out;
}

function releaseMeta(item: LibraryItem): AddonMeta | undefined {
  const hash = item.hash ? normalizeHash(item.hash) : undefined;
  if (!hash) return undefined;
  const candidate: Candidate = {
    key: `torrent:${hash}`,
    title: item.name,
    parsed: parseReleaseName(item.name),
    protocol: "torrent",
    sourceId: "library",
    sourceLabel: "Your library",
    infoHash: hash,
    magnet: buildMagnet(hash, item.name),
  };
  return {
    id: packReleaseMeta(candidate),
    type: "movie",
    name: item.name,
    genres: ["Your library"],
    ...(candidate.parsed.quality ? { releaseInfo: candidate.parsed.quality } : {}),
  };
}

/** Rows for the library catalog of one type: matched titles (deduplicated) plus, for movies, the rest. */
export async function libraryMetas(
  config: Config,
  type: MediaType,
  deps: { http: HttpClient; logger: Logger; baseUrl: string },
): Promise<AddonMeta[]> {
  if (!config.library) return [];
  const items = await libraryItems(config, deps.http, deps.logger, deps.baseUrl);
  const matched = await mapLimit(items, 6, async (item) => {
    const query = posterQueryFor(item.name);
    if (!query) return { item, meta: undefined };
    try {
      const match = await findTitle(deps.http, query);
      if (!match.id || !/^tt\d+$/.test(match.id)) return { item, meta: undefined };
      const meta: AddonMeta = {
        id: match.id,
        type: query.type,
        name: query.title,
        ...(match.poster ? { poster: match.poster } : {}),
      };
      return { item, meta };
    } catch {
      return { item, meta: undefined };
    }
  });
  const seen = new Set<string>();
  const out: AddonMeta[] = [];
  for (const { item, meta } of matched) {
    if (meta) {
      if (meta.type !== type || seen.has(meta.id)) continue;
      seen.add(meta.id);
      out.push(meta);
    } else if (type === "movie") {
      const release = releaseMeta(item);
      if (release) out.push(release);
    }
  }
  return out;
}

/** Test hook. */
export function clearLibraryCache(): void {
  listCache.clear();
}
