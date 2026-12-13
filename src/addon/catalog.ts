import { listItems, listKey, listMetas } from "../meta/lists.js";
import { truncate } from "../core/util.js";
import type { AddonMeta, Candidate, Config, Logger, MediaType } from "../core/types.js";
import type { HttpClient } from "../core/http.js";
import { topCinemeta, searchCinemeta, discoverCinemeta } from "../meta/cinemeta.js";
import { animeMovies, searchAnime, seasonAnime, trendingAnime } from "../meta/anilist.js";
import { adultEnabled, animeEnabled } from "../core/config.js";
import type { AdultScene, SourceContext } from "../sources/types.js";
import { buildAdultProviders, metadataProviders } from "../sources/index.js";
import { indexedRecent, pornddRecent, searchFilesWithIndex } from "../sources/files/index.js";
import { archiveSource } from "../sources/torrent/archive.js";
import { runSearch } from "../pipeline/search.js";
import { previewProxyUrl, proxyAddonImage } from "../core/images.js";
import { hasHostPreview } from "../sources/hosters/previews.js";
import { packReleaseMeta } from "./ids.js";
import { libraryMetas } from "./library.js";

export interface CatalogDeps {
  http: HttpClient;
  logger: Logger;
  baseUrl: string;
  clientIp?: string;
  signal?: AbortSignal;
}

export interface CatalogExtra {
  search?: string;
  genre?: string;
  skip?: number;
}

export function sceneToMeta(scene: AdultScene): AddonMeta {
  return {
    id: scene.id,
    type: "movie",
    name: scene.title,
    ...(scene.poster ? { poster: scene.poster } : {}),
    ...(scene.background ? { background: scene.background } : {}),
    ...(scene.description ? { description: truncate(scene.description, 600) } : {}),
    ...(scene.year ? { year: String(scene.year) } : {}),
    ...(scene.durationMinutes ? { runtime: `${scene.durationMinutes} min` } : {}),
    ...(scene.tags.length ? { genres: scene.tags.slice(0, 5) } : {}),
    ...(scene.url ? { website: scene.url } : {}),
  };
}

async function adultMetadata(config: Config, query: string, deps: CatalogDeps, limit: number): Promise<AdultScene[]> {
  const providers = metadataProviders(config);
  if (!providers.length) return [];
  const ctx = {
    config,
    http: deps.http,
    logger: deps.logger,
    baseUrl: deps.baseUrl,
    ...(deps.signal ? { signal: deps.signal } : {}),
  };
  const settled = await Promise.allSettled(providers.map((provider) => provider.search(query, ctx, limit)));
  const scenes: AdultScene[] = [];
  for (const result of settled) {
    if (result.status === "fulfilled") scenes.push(...result.value);
  }
  const seen = new Set<string>();
  return scenes.filter((scene) => {
    const key = scene.url ?? scene.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function candidateToMeta(candidate: Candidate): AddonMeta {
  return {
    id: packReleaseMeta(candidate),
    type: "movie",
    name: candidate.title,
    ...(candidate.poster ? { poster: candidate.poster } : {}),
    ...(candidate.description ? { description: truncate(candidate.description, 700) } : {}),
    ...(candidate.year ? { year: String(candidate.year) } : {}),
    ...(candidate.parsed.quality ? { releaseInfo: candidate.parsed.quality } : {}),
    genres: [candidate.sourceLabel],
  };
}

async function archiveMetas(config: Config, search: string, deps: CatalogDeps, limit: number): Promise<AddonMeta[]> {
  if (!search) return [];
  const ctx: SourceContext = {
    config,
    http: deps.http,
    logger: deps.logger,
    baseUrl: deps.baseUrl,
    ...(deps.signal ? { signal: deps.signal } : {}),
  };
  try {
    const candidates = await archiveSource.search({ type: "movie", title: search }, ctx, limit);
    return candidates.map(candidateToMeta);
  } catch (error) {
    deps.logger.debug({ err: String(error) }, "archive catalog failed");
    return [];
  }
}

async function handleCatalogInner(
  config: Config,
  type: MediaType,
  id: string,
  extra: CatalogExtra,
  deps: CatalogDeps,
): Promise<{ metas: AddonMeta[] }> {
  const search = extra.search?.trim() ?? "";
  const skip = extra.skip ?? 0;

  if (id === "quantum-library") {
    try {
      const metas = await libraryMetas(config, type, deps);
      return { metas: metas.slice(skip, skip + 100) };
    } catch (error) {
      deps.logger.debug({ err: String(error) }, "library catalog failed");
      return { metas: [] };
    }
  }

  if (id.startsWith("quantum-list-")) {
    const list = config.lists?.[Number(id.slice("quantum-list-".length))];
    const key = list ? listKey(config, list.source) : undefined;
    if (!list || !key) return { metas: [] };
    try {
      const items = await listItems(deps.http, list, key, deps.signal);
      return { metas: listMetas(items, type).slice(skip, skip + 100) };
    } catch (error) {
      deps.logger.debug({ err: String(error), list: list.source }, "list catalog failed");
      return { metas: [] };
    }
  }

  if (id === "quantum-movies" || id === "quantum-series") {
    const metas = search
      ? await searchCinemeta(deps.http, type, search, deps.signal)
      : await topCinemeta(deps.http, type, deps.signal);
    if (search && type === "movie") {
      metas.push(...(await archiveMetas(config, search, deps, 6)));
    }
    return { metas: metas.slice(skip, skip + 60) };
  }

  if (id === "quantum-movies-discover" || id === "quantum-series-discover") {
    const metas = await discoverCinemeta(
      deps.http,
      id.startsWith("quantum-movies") ? "movie" : "series",
      "top",
      { ...(extra.genre ? { genre: extra.genre } : {}), ...(skip ? { skip } : {}) },
      deps.signal,
    );
    return { metas: metas.slice(0, 60) };
  }

  if (id === "quantum-movies-rating" || id === "quantum-series-rating") {
    const metas = await discoverCinemeta(
      deps.http,
      id.startsWith("quantum-movies") ? "movie" : "series",
      "imdbRating",
      { ...(extra.genre ? { genre: extra.genre } : {}), ...(skip ? { skip } : {}) },
      deps.signal,
    );
    return { metas: metas.slice(0, 60) };
  }

  if (id.startsWith("quantum-anime")) {
    if (!animeEnabled(config)) return { metas: [] };
    if (id === "quantum-anime-trending") {
      return { metas: (await trendingAnime(deps.http, 40, deps.signal)).slice(skip, skip + 60) };
    }
    if (id === "quantum-anime-season") {
      return { metas: (await seasonAnime(deps.http, 40, deps.signal)).slice(skip, skip + 60) };
    }
    if (id === "quantum-anime-movies") {
      const metas = await animeMovies(deps.http, search || undefined, 40, deps.signal);
      return { metas: metas.slice(skip, skip + 60) };
    }
    const metas = search
      ? await searchAnime(deps.http, search, 40, deps.signal)
      : await trendingAnime(deps.http, 40, deps.signal);
    return { metas: metas.slice(skip, skip + 60) };
  }

  if (id === "quantum-archive") {
    const metas = await archiveMetas(config, search, deps, 24);
    return { metas: metas.slice(skip, skip + 60) };
  }

  if (id === "quantum-adult" || id === "quantum-adult-recent") {
    const genre = extra.genre?.trim();
    const query = search || (genre && genre !== "Trending" ? genre : "");
    const metas: AddonMeta[] = [];
    const seen = new Set<string>();

    const scenes = query ? await adultMetadata(config, query, deps, 25) : await adultRecent(config, genre, deps, 25);
    for (const scene of scenes) {
      if (seen.has(scene.id)) continue;
      seen.add(scene.id);
      metas.push(sceneToMeta(scene));
    }

    // Keyless fallback / extra variety: adult torrents as directly playable metas.
    if (metas.length < 20) {
      if (query) {
        const web = buildAdultProviders(config).find((provider) => provider.id === "web");
        if (web) {
          try {
            const scenes = await web.search(
              query,
              {
                config,
                http: deps.http,
                logger: deps.logger,
                baseUrl: deps.baseUrl,
                ...(deps.signal ? { signal: deps.signal } : {}),
              },
              12,
            );
            for (const scene of scenes) {
              if (seen.has(scene.id)) continue;
              seen.add(scene.id);
              metas.push(sceneToMeta(scene));
              if (metas.length >= 25) break;
            }
          } catch (error) {
            deps.logger.debug({ err: String(error) }, "adult web catalog failed");
          }
        }
      }
      const torrentQuery = query || (genre && genre !== "Trending" ? genre : "xxx");
      try {
        const candidates = await runSearch(
          config,
          {
            type: "movie",
            title: torrentQuery,
            adult: true,
            ...(genre ? { extraTerms: [genre] } : {}),
          },
          {
            http: deps.http,
            logger: deps.logger,
            baseUrl: deps.baseUrl,
            ...(deps.clientIp ? { clientIp: deps.clientIp } : {}),
            ...(deps.signal ? { signal: deps.signal } : {}),
          },
        );
        for (const candidate of candidates) {
          if (metas.length >= 25) break;
          if (!candidate.adult) continue;
          const packed =
            candidate.protocol === "web" && candidate.metadataId?.startsWith("quantum:w:")
              ? candidate.metadataId
              : packReleaseMeta(candidate);
          if (seen.has(packed)) continue;
          seen.add(packed);
          metas.push({
            id: packed,
            type: "movie",
            name: candidate.title,
            ...(candidate.poster ? { poster: candidate.poster } : {}),
            ...(candidate.protocol === "web" ? { genres: ["Stream"] } : {}),
            ...(candidate.parsed.quality ? { releaseInfo: candidate.parsed.quality } : {}),
          });
        }
      } catch (error) {
        deps.logger.debug({ err: String(error) }, "adult torrent catalog failed");
      }
    }

    return { metas: metas.slice(skip, skip + 60) };
  }

  if (id === "quantum-files" || id === "quantum-files-recent") {
    const ctx = {
      http: deps.http,
      logger: deps.logger,
      baseUrl: deps.baseUrl,
      ...(deps.signal ? { signal: deps.signal } : {}),
    };
    const genre = extra.genre?.trim();
    let candidates: Candidate[];
    try {
      // File catalogs are safe unless the config also opted into adult content.
      const adult = adultEnabled(config);
      if ((id === "quantum-files-recent" && !search) || (!adult && !search && !genre)) {
        candidates = await indexedRecent(40, adult ? "adult" : "safe");
        if (adult) {
          try {
            candidates.push(...(await pornddRecent({ config, ...ctx }, 20)));
          } catch (error) {
            deps.logger.debug({ err: String(error) }, "recent file source failed");
          }
        }
      } else {
        candidates = await searchFilesWithIndex(
          config,
          {
            type: "movie",
            title: search || genre || "onlyfans",
            adult,
            ...(genre && genre !== "FileJoker" && search ? { extraTerms: [genre] } : {}),
          },
          ctx,
          40,
        );
      }
    } catch (error) {
      deps.logger.debug({ err: String(error) }, "file catalog failed");
      candidates = [];
    }
    // Index previews (the publishing post's picture) and host thumbnails go through the
    // pass-through preview route, so the server never keeps the pictures.
    const withPreviews = candidates.map((candidate) => {
      const link = candidate.webUrl;
      if (!link) return candidate;
      const fromIndex = candidate.sourceId === "index" ? candidate.poster : undefined;
      if (!fromIndex && (candidate.poster || !hasHostPreview(link))) return candidate;
      return { ...candidate, poster: previewProxyUrl(deps.baseUrl, link, fromIndex) };
    });
    return { metas: withPreviews.map(candidateToMeta).slice(skip, skip + 60) };
  }

  return { metas: [] };
}

/** Catalog handler that routes every poster/background through the image proxy. */
export async function handleCatalog(
  config: Config,
  type: MediaType,
  id: string,
  extra: CatalogExtra,
  deps: CatalogDeps,
): Promise<{ metas: AddonMeta[] }> {
  const result = await handleCatalogInner(config, type, id, extra, deps);
  return { metas: result.metas.map((meta) => proxyAddonImage(deps.baseUrl, meta)) };
}

async function adultRecent(
  config: Config,
  genre: string | undefined,
  deps: CatalogDeps,
  limit: number,
): Promise<AdultScene[]> {
  const providers = buildAdultProviders(config).filter((provider) => provider.id !== "web" && provider.recent);
  if (!providers.length) return [];
  const ctx = {
    config,
    http: deps.http,
    logger: deps.logger,
    baseUrl: deps.baseUrl,
    ...(deps.signal ? { signal: deps.signal } : {}),
  };
  const settled = await Promise.allSettled(
    providers.map((provider) => provider.recent!(ctx, limit, genre && genre !== "Trending" ? genre : undefined)),
  );
  const scenes: AdultScene[] = [];
  for (const result of settled) if (result.status === "fulfilled") scenes.push(...result.value);
  return scenes;
}
