import { createCache, cacheKey } from "../../core/cache.js";
import { parseReleaseName, queryMatches } from "../../core/title.js";
import type { AdultProvider, AdultScene, SourceContext } from "../types.js";

const DEFAULT_URL = "https://stashdb.org/graphql";
const FANSDB_URL = "https://fansdb.cc/graphql";
const CACHE_TTL = 10 * 60_000;

const searchCache = createCache<AdultScene[]>({ max: 400, ttlMs: CACHE_TTL });
const findCache = createCache<AdultScene | undefined>({ max: 800, ttlMs: 6 * 60 * 60_000 });

interface StashImage {
  url?: string;
}

interface StashScene {
  id?: string;
  title?: string;
  date?: string;
  details?: string;
  duration?: number;
  images?: StashImage[];
  studio?: { name?: string };
  performers?: Array<{ performer?: { name?: string } }>;
  tags?: Array<{ name?: string }>;
  urls?: Array<{ url?: string }>;
}

interface StashSearchResponse {
  data?: {
    searchScenes?: {
      count?: number;
      scenes?: StashScene[];
    };
    queryScenes?: {
      count?: number;
      scenes?: StashScene[];
    };
    findScene?: StashScene;
  };
  errors?: Array<{ message?: string }>;
}

const SCENE_FIELDS = `
  id
  title
  date
  details
  duration
  images { url }
  studio { name }
  performers { performer { name } }
  tags { name }
  urls { url }
`;

const SEARCH_QUERY = `
  query QuantumSearch($term: String!, $limit: Int!) {
    searchScenes(term: $term, limit: $limit) {
      count
      scenes { ${SCENE_FIELDS} }
    }
  }
`;

const FIND_QUERY = `
  query QuantumFind($id: ID!) {
    findScene(id: $id) { ${SCENE_FIELDS} }
  }
`;

const RECENT_QUERY = `
  query QuantumRecent($perPage: Int!, $page: Int!) {
    queryScenes(input: { page: $page, per_page: $perPage, direction: DESC, sort: DATE }) {
      count
      scenes { ${SCENE_FIELDS} }
    }
  }
`;

function mapScene(item: StashScene, provider: "stashdb" | "fansdb", prefix: "s" | "f"): AdultScene {
  const id = item.id ?? "unknown";
  const title = item.title ?? "Untitled";
  const parsed = parseReleaseName(title);
  const poster = item.images?.find((image) => image.url)?.url;
  const performers = (item.performers ?? [])
    .map((p) => p.performer?.name)
    .filter((name): name is string => Boolean(name));
  const tags = (item.tags ?? []).map((t) => t.name).filter((name): name is string => Boolean(name));
  const date = item.date;
  const year = date ? Number(date.slice(0, 4)) : parsed.year;
  return {
    provider,
    id: `quantum:${prefix}:${id}`,
    title,
    ...(date ? { date } : {}),
    ...(year ? { year } : {}),
    ...(poster ? { poster } : {}),
    ...(item.details ? { description: item.details.slice(0, 2000) } : {}),
    performers,
    ...(item.studio?.name ? { site: item.studio.name } : {}),
    tags,
    ...(item.duration ? { durationMinutes: Math.round(item.duration / 60) } : {}),
    ...(item.urls?.find((u) => u.url)?.url ? { url: item.urls.find((u) => u.url)?.url } : {}),
    protocol: "metadata",
  };
}

async function graphql(
  ctx: SourceContext,
  url: string,
  key: string,
  query: string,
  variables: Record<string, unknown>,
  label: string,
): Promise<StashSearchResponse | undefined> {
  try {
    const response = await ctx.http.json<StashSearchResponse>(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: key,
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({ query, variables }),
      timeoutMs: 12_000,
      signal: ctx.signal,
      // The endpoint may come from a user's configuration.
      publicOnly: true,
    });
    if (response.errors?.length) {
      ctx.logger.debug({ errors: response.errors, source: label }, `${label} GraphQL errors`);
      return undefined;
    }
    return response;
  } catch (error) {
    ctx.logger.debug({ err: String(error), source: label }, `${label} request failed`);
    return undefined;
  }
}

export interface StashboxOptions {
  id: "stashdb" | "fansdb";
  label: string;
  endpoint: string;
  key: string | undefined;
  prefix: "s" | "f";
}

/** Shared client for StashDB and FansDB: same GraphQL protocol, different endpoint and ids. */
export function createStashboxProvider(options: StashboxOptions): AdultProvider {
  const { id, label, endpoint, key, prefix } = options;
  const cacheKeyFor = (...parts: Array<string | number | undefined>) =>
    cacheKey([id, endpoint, ...parts.filter((part): part is string | number => part !== undefined)]);
  return {
    id,
    label,
    enabled(_config) {
      return Boolean(key);
    },
    async search(query, ctx, limit): Promise<AdultScene[]> {
      if (!key || !query.trim()) return [];
      return searchCache.getOrSet(cacheKeyFor("search", query.toLowerCase(), limit), CACHE_TTL, async () => {
        const response = await graphql(
          ctx,
          endpoint,
          key,
          SEARCH_QUERY,
          { term: query, limit: Math.min(40, Math.max(10, limit)) },
          label,
        );
        const scenes = (response?.data?.searchScenes?.scenes ?? []).map((scene) => mapScene(scene, id, prefix));
        return scenes.filter((scene) => queryMatches(query, [scene.title, ...scene.performers, ...scene.tags]));
      });
    },
    async find(metaId, ctx): Promise<AdultScene | undefined> {
      if (!metaId.startsWith(`quantum:${prefix}:`)) return undefined;
      const sceneId = metaId.slice(`quantum:${prefix}:`.length);
      if (!key || !sceneId) return undefined;
      return findCache.getOrSet(cacheKeyFor("find", sceneId), 6 * 60 * 60_000, async () => {
        const response = await graphql(ctx, endpoint, key, FIND_QUERY, { id: sceneId }, label);
        return response?.data?.findScene ? mapScene(response.data.findScene, id, prefix) : undefined;
      });
    },
    async recent(ctx, limit, genre, page = 1): Promise<AdultScene[]> {
      if (!key) return [];
      if (genre) {
        const scenes = this.search ? await this.search(genre, ctx, Math.min(40, Math.max(10, limit * page))) : [];
        return scenes.slice((page - 1) * limit, page * limit);
      }
      return searchCache.getOrSet(cacheKeyFor("recent", limit, page), CACHE_TTL, async () => {
        const response = await graphql(
          ctx,
          endpoint,
          key,
          RECENT_QUERY,
          {
            perPage: Math.min(40, Math.max(10, limit)),
            page: Math.max(1, Math.trunc(page)),
          },
          label,
        );
        return (response?.data?.queryScenes?.scenes ?? []).map((scene) => mapScene(scene, id, prefix));
      });
    },
  };
}

export function createStashdbProvider(key: string | undefined, url: string | undefined): AdultProvider {
  return createStashboxProvider({
    id: "stashdb",
    label: "StashDB",
    endpoint: url ?? DEFAULT_URL,
    key,
    prefix: "s",
  });
}

export function createFansdbProvider(key: string | undefined): AdultProvider {
  return createStashboxProvider({
    id: "fansdb",
    label: "FansDB",
    endpoint: FANSDB_URL,
    key,
    prefix: "f",
  });
}

export const STASHDB_DEFAULT_URL = DEFAULT_URL;
export const FANSDB_DEFAULT_URL = FANSDB_URL;
