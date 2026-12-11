import { truncate } from "../core/util.js";
import type { AddonMeta, Config, Logger, MediaType } from "../core/types.js";
import type { HttpClient } from "../core/http.js";
import { topCinemeta, searchCinemeta } from "../meta/cinemeta.js";
import type { AdultScene } from "../sources/types.js";
import { buildAdultProviders, metadataProviders } from "../sources/index.js";
import { runSearch } from "../pipeline/search.js";
import { packReleaseMeta } from "./ids.js";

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

async function adultMetadata(
  config: Config,
  query: string,
  deps: CatalogDeps,
  limit: number,
): Promise<AdultScene[]> {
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

export async function handleCatalog(
  config: Config,
  type: MediaType,
  id: string,
  extra: CatalogExtra,
  deps: CatalogDeps,
): Promise<{ metas: AddonMeta[] }> {
  const search = extra.search?.trim() ?? "";
  const skip = extra.skip ?? 0;

  if (id === "quantum-movies" || id === "quantum-series") {
    const metas = search
      ? await searchCinemeta(deps.http, type, search, deps.signal)
      : await topCinemeta(deps.http, type, deps.signal);
    return { metas: metas.slice(skip, skip + 60) };
  }

  if (id === "quantum-adult" || id === "quantum-adult-recent") {
    const genre = extra.genre?.trim();
    const query = search || (genre && genre !== "Trending" ? genre : "");
    const metas: AddonMeta[] = [];
    const seen = new Set<string>();

    const scenes = query
      ? await adultMetadata(config, query, deps, 25)
      : await adultRecent(config, genre, deps, 25);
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
            const scenes = await web.search(query, {
              config,
              http: deps.http,
              logger: deps.logger,
              baseUrl: deps.baseUrl,
              ...(deps.signal ? { signal: deps.signal } : {}),
            }, 12);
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
      const torrentQuery =
        query ||
        (genre && genre !== "Trending" ? genre : "xxx");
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

  return { metas: [] };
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
