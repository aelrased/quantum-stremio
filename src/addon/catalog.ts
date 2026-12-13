import { listItems, listKey, listMetas } from "../meta/lists.js";
import { truncate } from "../core/util.js";
import type { AddonMeta, Candidate, Config, Logger, MediaType } from "../core/types.js";
import type { HttpClient } from "../core/http.js";
import { topCinemeta, searchCinemeta, discoverCinemeta } from "../meta/cinemeta.js";
import { animeMovies, searchAnime, seasonAnime, trendingAnime } from "../meta/anilist.js";
import { adultEnabled, animeEnabled } from "../core/config.js";
import type { AdultScene, SourceContext } from "../sources/types.js";
import { buildAdultProviders, metadataProviders } from "../sources/index.js";
import { indexedRecent, isSafeCandidate, pornddRecent, searchFilesWithIndex } from "../sources/files/index.js";
import { looksMainstream } from "../sources/files/safety.js";
import { posterQueryFor } from "../server/posters.js";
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

/** Genre pills that name a hoster; the rest of `FILE_GENRES` are content or quality words. */
const FILE_GENRE_HOSTER: Record<string, string> = {
  FileJoker: "filejoker",
  K2S: "keep2share",
  TezFiles: "tezfiles",
  GoFile: "gofile",
  Bunkr: "bunkr",
  Turbo: "turbo",
  "Turbo.cr": "turbo",
};

/** Genre pills that filter the release instead of its title text. */
const FILE_GENRE_QUALITY: Record<string, string> = {
  "4K": "2160p",
  "1080p": "1080p",
  "720p": "720p",
};

const FILE_GENRE_KIND: Record<string, "movie" | "series"> = {
  TV: "series",
  Films: "movie",
};

/** Read the browse-row filters a genre pill asks for, and any word to add to a text search. */
function fileGenreFilter(genre: string | undefined): {
  hoster?: string;
  word?: string;
  quality?: string;
  kind?: "movie" | "series";
  extraTerms?: string[];
} {
  if (!genre) return {};
  const hoster = FILE_GENRE_HOSTER[genre];
  if (hoster) return { hoster };
  const quality = FILE_GENRE_QUALITY[genre];
  if (quality) return { quality };
  const kind = FILE_GENRE_KIND[genre];
  if (kind) return { kind };
  return { word: genre, extraTerms: [genre] };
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
    const seen = new Set<string>();
    const dedupe = (metas: AddonMeta[]): AddonMeta[] => {
      const out: AddonMeta[] = [];
      for (const meta of metas) {
        const key = meta.name.toLowerCase().replace(/\s+/g, " ").trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push(meta);
      }
      return out;
    };

    // Providers know release metadata but cannot page (and cap at 25). They lead the first page;
    // the local index — where most FileJoker/K2S links live — fills it and supplies every
    // following page, so "Adult new" is not stuck at a couple of dozen rows.
    const scenes = query ? await adultMetadata(config, query, deps, 60) : await adultRecent(config, genre, deps, 60);
    const providerMetas = dedupe(scenes.map(sceneToMeta));
    const word = genre && genre !== "Trending" ? genre : undefined;
    let metas: AddonMeta[];
    if (search) {
      // A text search combines the metadata providers with the indexed hoster links (FileJoker,
      // K2S, …), which is where most of the catalogue lives.
      let found: Candidate[] = [];
      try {
        found = await searchFilesWithIndex(
          config,
          { type: "movie", title: search, adult: true },
          {
            http: deps.http,
            logger: deps.logger,
            baseUrl: deps.baseUrl,
            ...(deps.signal ? { signal: deps.signal } : {}),
          },
          Math.min(200, skip + 60),
        );
      } catch (error) {
        deps.logger.debug({ err: String(error) }, "adult index search failed");
      }
      metas = [...providerMetas, ...dedupe(found.map(candidateToMeta))].slice(skip, skip + 60);
    } else {
      const fromProviders = providerMetas.slice(skip);
      const needed = Math.max(0, 60 - fromProviders.length);
      const offset = Math.max(0, skip - providerMetas.length);
      const indexed = await indexedRecent(needed, "adultOnly", offset, word ? { word } : {});
      metas = dedupe([...fromProviders, ...indexed.map(candidateToMeta)]);
    }

    // Keyless fallback / extra variety: adult torrents as directly playable metas.
    if (skip === 0 && metas.length < 20) {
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
            for (const meta of dedupe(scenes.map(sceneToMeta))) {
              metas.push(meta);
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
          const meta: AddonMeta = {
            id: packed,
            type: "movie",
            name: candidate.title,
            ...(candidate.poster ? { poster: candidate.poster } : {}),
            ...(candidate.protocol === "web" ? { genres: ["Stream"] } : {}),
            ...(candidate.parsed.quality ? { releaseInfo: candidate.parsed.quality } : {}),
          };
          for (const fresh of dedupe([meta])) metas.push(fresh);
        }
      } catch (error) {
        deps.logger.debug({ err: String(error) }, "adult torrent catalog failed");
      }
    }

    return { metas: metas.slice(0, 60) };
  }

  if (id === "quantum-files" || id === "quantum-files-recent") {
    const ctx = {
      http: deps.http,
      logger: deps.logger,
      baseUrl: deps.baseUrl,
      ...(deps.signal ? { signal: deps.signal } : {}),
    };
    const genre = extra.genre?.trim();
    const adult = adultEnabled(config);
    const browsing = id === "quantum-files-recent" || !search;
    const { extraTerms, ...recentFilter } = fileGenreFilter(genre);
    let candidates: Candidate[] = [];
    try {
      if (browsing) {
        // Paged over the whole index, with one row per release. Adult-enabled configs get a mix
        // of mainstream and adult rows instead of whichever refresh batch happened to be newest.
        candidates = await indexedRecent(skip + 60, adult ? "mixed" : "safe", skip, recentFilter);
        if (adult && skip === 0) {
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
            title: search || recentFilter.word || "onlyfans",
            adult,
            ...(search && extraTerms ? { extraTerms } : {}),
          },
          ctx,
          Math.min(200, skip + 60),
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
    // Mainstream releases without a post picture get a Cinemeta poster, resolved lazily by the
    // poster route when Stremio asks for the image. Adult rows never get a poster lookup.
    const withArt = withPreviews.map((candidate) => {
      if (candidate.poster || !isSafeCandidate(candidate) || !looksMainstream(candidate.title)) return candidate;
      const query = posterQueryFor(candidate.title);
      if (!query) return candidate;
      const params = new URLSearchParams({
        t: query.title,
        k: query.type,
        ...(query.year ? { y: String(query.year) } : {}),
      });
      return { ...candidate, poster: `${deps.baseUrl}/files/poster?${params.toString()}` };
    });
    const metas = withArt.map(candidateToMeta);
    return { metas: browsing ? metas.slice(0, 60) : metas.slice(skip, skip + 60) };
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
