import type { AddonMeta, Candidate, Config, Logger, MediaType } from "../core/types.js";
import type { HttpClient } from "../core/http.js";
import { createCache, cacheKey } from "../core/cache.js";
import { normalizeText } from "../core/title.js";
import { fetchCinemetaMeta, searchCinemeta } from "../meta/cinemeta.js";
import { fetchAnimeMeta, parseAnilistId } from "../meta/anilist.js";
import { posterQueryFor } from "../server/posters.js";
import { buildAdultProviders } from "../sources/index.js";
import { sceneToMeta } from "./catalog.js";
import { unpackReleaseMeta } from "./ids.js";
import { unpackWebScene } from "../sources/adult/tpdb.js";
import { proxyAddonImage } from "../core/images.js";

export interface MetaDeps {
  http: HttpClient;
  logger: Logger;
  baseUrl: string;
  signal?: AbortSignal;
}

const releaseMetaCache = createCache<AddonMeta | undefined>({ max: 200, ttlMs: 6 * 60 * 60_000 });

/**
 * Cinemeta metadata for a mainstream release name, so a file-index detail page shows a real
 * synopsis, background art, genres, cast and rating instead of a bare file name. Looked up once per
 * title and cached for six hours; adult rows never reach here.
 */
async function cinemetaForRelease(candidate: Candidate, deps: MetaDeps): Promise<AddonMeta | undefined> {
  const q = posterQueryFor(candidate.title);
  if (!q) return undefined;
  const key = cacheKey(["release-meta", q.type, q.title.toLowerCase(), q.year ?? 0]);
  return releaseMetaCache.getOrSet(key, 6 * 60 * 60_000, async () => {
    try {
      const results = await searchCinemeta(deps.http, q.type, q.title, deps.signal);
      const wanted = normalizeText(q.title);
      const best = results.find((result) => {
        const name = normalizeText(result.name);
        if (name !== wanted && !name.includes(wanted) && !wanted.includes(name)) return false;
        const year = Number(result.year);
        if (q.year && Number.isFinite(year) && year > 0 && Math.abs(year - q.year) > 1) return false;
        return true;
      });
      if (!best) return undefined;
      return await fetchCinemetaMeta(deps.http, q.type, best.id, deps.signal);
    } catch {
      return undefined;
    }
  });
}

async function handleMetaInner(
  config: Config,
  type: MediaType,
  id: string,
  deps: MetaDeps,
): Promise<{ meta?: AddonMeta }> {
  if (id.startsWith("quantum:a:") || id.startsWith("quantum:s:") || id.startsWith("quantum:f:")) {
    const providers = buildAdultProviders(config).filter((provider) => provider.find);
    const ctx = {
      config,
      http: deps.http,
      logger: deps.logger,
      baseUrl: deps.baseUrl,
      ...(deps.signal ? { signal: deps.signal } : {}),
    };
    for (const provider of providers) {
      try {
        const scene = await provider.find!(id, ctx);
        if (scene) return { meta: sceneToMeta(scene) };
      } catch (error) {
        deps.logger.debug({ err: String(error), id }, "adult meta lookup failed");
      }
    }
    return {};
  }

  if (id.startsWith("quantum:w:")) {
    const scene = unpackWebScene(id);
    if (!scene) return {};
    return {
      meta: {
        id,
        type: "movie",
        name: scene.title,
        ...(scene.poster ? { poster: scene.poster } : {}),
        ...(scene.duration ? { runtime: `${scene.duration} min` } : {}),
        ...(scene.url
          ? {
              website: scene.url,
              description: `Full scene on ${scene.extractor ?? "the source site"}.`,
            }
          : {}),
        genres: scene.extractor ? ["Adult", scene.extractor] : ["Adult"],
      },
    };
  }

  if (id.startsWith("quantum:r:")) {
    const candidate = unpackReleaseMeta(id);
    if (!candidate) return {};
    const extra = candidate.adult ? undefined : await cinemetaForRelease(candidate, deps);
    return {
      meta: {
        id,
        type: "movie",
        name: candidate.title,
        ...((candidate.poster ?? extra?.poster) ? { poster: candidate.poster ?? extra?.poster } : {}),
        ...(extra?.background ? { background: extra.background } : {}),
        ...(extra?.logo ? { logo: extra.logo } : {}),
        ...(extra?.description ? { description: extra.description } : {}),
        ...(extra?.released ? { released: extra.released } : {}),
        ...((candidate.parsed.quality ?? extra?.releaseInfo)
          ? { releaseInfo: candidate.parsed.quality ?? extra?.releaseInfo }
          : {}),
        ...(candidate.year ? { year: String(candidate.year) } : extra?.year ? { year: extra.year } : {}),
        ...(extra?.genres?.length
          ? { genres: extra.genres }
          : candidate.tags?.length
            ? { genres: candidate.tags.slice(0, 5) }
            : candidate.adult
              ? { genres: ["Adult"] }
              : {}),
        ...(extra?.cast?.length
          ? { cast: extra.cast }
          : candidate.performers?.length
            ? { cast: candidate.performers }
            : {}),
        ...(extra?.imdbRating ? { imdbRating: extra.imdbRating } : {}),
        ...(extra?.trailerStreams?.length ? { trailerStreams: extra.trailerStreams } : {}),
        ...(candidate.webUrl ? { website: candidate.webUrl } : extra?.website ? { website: extra.website } : {}),
      },
    };
  }

  if (id.startsWith("anilist:")) {
    // Anime ids are `anilist:<id>` (or `anilist:<id>:<season>:<episode>` for episode streams).
    // The detail page always wants the series meta; Cinemeta has no entry for these ids.
    const parsed = parseAnilistId(id);
    if (!parsed) return {};
    const meta = await fetchAnimeMeta(deps.http, parsed.id, deps.signal);
    return meta ? { meta } : {};
  }

  const meta = await fetchCinemetaMeta(deps.http, type, id, deps.signal);
  return meta ? { meta } : {};
}

/** Meta handler that routes posters through the image proxy. */
export async function handleMeta(
  config: Config,
  type: MediaType,
  id: string,
  deps: MetaDeps,
): Promise<{ meta?: AddonMeta }> {
  const result = await handleMetaInner(config, type, id, deps);
  return result.meta ? { meta: proxyAddonImage(deps.baseUrl, result.meta) } : result;
}
