import { resolveFilters } from "../core/config.js";
import { rankCandidates } from "../core/scoring.js";
import type { HttpClient } from "../core/http.js";
import { parseReleaseName } from "../core/title.js";
import type { Candidate, Config, Logger, SearchQuery } from "../core/types.js";
import { uniqueBy } from "../core/util.js";
import { checkCachedForCandidates, createDebridProviders } from "../debrid/index.js";
import { scheduleWarmCache } from "../debrid/warm.js";
import { buildAdultProviders, buildSources } from "../sources/index.js";
import type { AdultScene, SourceContext } from "../sources/types.js";
import { recordSource } from "./source-stats.js";

export interface SearchContext {
  http: HttpClient;
  logger: Logger;
  baseUrl: string;
  clientIp?: string;
  signal?: AbortSignal;
}

function sceneToCandidate(scene: AdultScene, sourceLabel: string): Candidate | undefined {
  const url = scene.webUrl ?? scene.url;
  if (scene.protocol !== "web" || !url) return undefined;
  const parsed = parseReleaseName(scene.title);
  return {
    key: `web:${url}`,
    title: scene.title,
    parsed: { ...parsed, adult: true },
    protocol: "web",
    sourceId: "web",
    sourceLabel,
    webUrl: url,
    ...(scene.extractor ? { webExtractor: scene.extractor } : {}),
    adult: true,
    ...(scene.poster ? { poster: scene.poster } : {}),
    ...(scene.background ? { background: scene.background } : {}),
    ...(scene.description ? { description: scene.description } : {}),
    ...(scene.performers.length ? { performers: scene.performers } : {}),
    ...(scene.site ? { site: scene.site } : {}),
    ...(scene.tags.length ? { tags: scene.tags } : {}),
    metadataId: scene.id,
    ...(scene.year ? { year: scene.year } : {}),
  };
}

export async function collectCandidates(config: Config, query: SearchQuery, ctx: SearchContext): Promise<Candidate[]> {
  const filters = resolveFilters(config);
  const sourceCtx: SourceContext = {
    config,
    http: ctx.http,
    logger: ctx.logger,
    baseUrl: ctx.baseUrl,
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  };
  const sources = buildSources(config).filter(
    (source) => source.supports(query) && (!source.adultOnly || query.adult === true),
  );
  const settled = await Promise.allSettled(
    sources.map(async (source) => {
      const started = performance.now();
      try {
        const found = await source.search(query, sourceCtx, filters.maxPerSource);
        recordSource(source.id, performance.now() - started, true);
        return found;
      } catch (error) {
        recordSource(source.id, performance.now() - started, false);
        throw error;
      }
    }),
  );
  const candidates: Candidate[] = [];
  settled.forEach((result, index) => {
    const source = sources[index];
    if (result.status === "fulfilled") {
      candidates.push(...result.value);
    } else {
      ctx.logger.debug({ source: source?.id, err: String(result.reason) }, "source search failed");
    }
  });

  if (query.adult) {
    const web = buildAdultProviders(config).find((provider) => provider.id === "web");
    if (web) {
      try {
        const scenes = await web.search(query.title, sourceCtx, 12);
        for (const scene of scenes) {
          const candidate = sceneToCandidate(scene, "Stream");
          if (candidate) candidates.push(candidate);
        }
      } catch (error) {
        ctx.logger.debug({ err: String(error) }, "adult web search failed");
      }
    }
  }

  return uniqueBy(candidates, (candidate) => candidate.key);
}

/** Full search: fan out, cache-check, rank. */
export async function runSearch(config: Config, query: SearchQuery, ctx: SearchContext): Promise<Candidate[]> {
  const filters = resolveFilters(config);
  const candidates = await collectCandidates(config, query, ctx);
  const providers = createDebridProviders(config);
  if (providers.length && candidates.length) {
    await checkCachedForCandidates(
      candidates,
      providers,
      config,
      {
        http: ctx.http,
        logger: ctx.logger,
        key: "",
        baseUrl: ctx.baseUrl,
        ...(ctx.clientIp ? { clientIp: ctx.clientIp } : {}),
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      },
      filters.cacheCheckTimeoutMs,
    );
  }
  const ranked = rankCandidates(candidates, query, config);
  // Hand the best uncached releases to the user's own debrid account in the background; a later
  // search for the same title then finds them cached.
  if (ranked.length && query.title) scheduleWarmCache(config, ranked, ctx);
  return ranked;
}

export { sceneToCandidate };
