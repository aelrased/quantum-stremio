import type { AddonMeta, Config, Logger, MediaType } from "../core/types.js";
import type { HttpClient } from "../core/http.js";
import { fetchCinemetaMeta } from "../meta/cinemeta.js";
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
        ...(scene.url ? { website: scene.url } : {}),
      },
    };
  }

  if (id.startsWith("quantum:r:")) {
    const candidate = unpackReleaseMeta(id);
    if (!candidate) return {};
    return {
      meta: {
        id,
        type: "movie",
        name: candidate.title,
        ...(candidate.poster ? { poster: candidate.poster } : {}),
        ...(candidate.parsed.quality ? { releaseInfo: candidate.parsed.quality } : {}),
        ...(candidate.year ? { year: String(candidate.year) } : {}),
        ...(candidate.performers?.length ? { cast: candidate.performers } : {}),
        ...(candidate.tags?.length
          ? { genres: candidate.tags.slice(0, 5) }
          : candidate.adult
            ? { genres: ["Adult"] }
            : {}),
      },
    };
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
