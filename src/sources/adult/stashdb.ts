import { createCache, cacheKey } from "../../core/cache.js";
import { parseReleaseName } from "../../core/title.js";
import type { AdultProvider, AdultScene, SourceContext } from "../types.js";

const DEFAULT_URL = "https://stashdb.org/graphql";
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
  query QuantumRecent($perPage: Int!) {
    queryScenes(input: { page: 1, per_page: $perPage, direction: DESC, sort: DATE }) {
      count
      scenes { ${SCENE_FIELDS} }
    }
  }
`;

function mapScene(item: StashScene): AdultScene {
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
    provider: "stashdb",
    id: `quantum:s:${id}`,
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
      ctx.logger.debug({ errors: response.errors, source: "stashdb" }, "StashDB GraphQL errors");
      return undefined;
    }
    return response;
  } catch (error) {
    ctx.logger.debug({ err: String(error), source: "stashdb" }, "StashDB request failed");
    return undefined;
  }
}

export function createStashdbProvider(key: string | undefined, url: string | undefined): AdultProvider {
  return {
    id: "stashdb",
    label: "StashDB",
    enabled(_config) {
      return Boolean(key);
    },
    async search(query, ctx, limit): Promise<AdultScene[]> {
      // The key and the URL always come as a pair; see buildAdultProviders.
      const apiKey = key;
      const endpoint = url ?? DEFAULT_URL;
      if (!apiKey || !query.trim()) return [];
      return searchCache.getOrSet(cacheKey(["stashdb", endpoint, query.toLowerCase(), limit]), CACHE_TTL, async () => {
        const response = await graphql(ctx, endpoint, apiKey, SEARCH_QUERY, {
          term: query,
          limit: Math.min(40, Math.max(10, limit)),
        });
        return (response?.data?.searchScenes?.scenes ?? []).map(mapScene);
      });
    },
    async find(metaId, ctx): Promise<AdultScene | undefined> {
      if (!metaId.startsWith("quantum:s:")) return undefined;
      const id = metaId.slice("quantum:s:".length);
      // The key and the URL always come as a pair; see buildAdultProviders.
      const apiKey = key;
      const endpoint = url ?? DEFAULT_URL;
      if (!apiKey || !id) return undefined;
      return findCache.getOrSet(cacheKey(["stashdb-find", endpoint, id]), 6 * 60 * 60_000, async () => {
        const response = await graphql(ctx, endpoint, apiKey, FIND_QUERY, { id });
        return response?.data?.findScene ? mapScene(response.data.findScene) : undefined;
      });
    },
    async recent(ctx, limit, genre): Promise<AdultScene[]> {
      // The key and the URL always come as a pair; see buildAdultProviders.
      const apiKey = key;
      const endpoint = url ?? DEFAULT_URL;
      if (!apiKey) return [];
      if (genre) return this.search ? this.search(genre, ctx, limit) : [];
      return searchCache.getOrSet(cacheKey(["stashdb-recent", endpoint, limit]), CACHE_TTL, async () => {
        const response = await graphql(ctx, endpoint, apiKey, RECENT_QUERY, {
          perPage: Math.min(40, Math.max(10, limit)),
        });
        return (response?.data?.queryScenes?.scenes ?? []).map(mapScene);
      });
    },
  };
}

export const STASHDB_DEFAULT_URL = DEFAULT_URL;
