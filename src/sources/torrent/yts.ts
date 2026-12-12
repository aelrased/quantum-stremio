import type { Candidate, SearchQuery } from "../../core/types.js";
import type { Source, SourceContext } from "../types.js";
import { makeTorrentCandidate, titleOnly } from "./common.js";

interface YtsTorrent {
  url?: string;
  hash?: string;
  quality?: string;
  type?: string;
  size_bytes?: number;
  seeds?: number;
  peers?: number;
}

interface YtsMovie {
  id?: number;
  title?: string;
  year?: number;
  cover_image?: string;
  medium_cover_image?: string;
  large_cover_image?: string;
  torrents?: YtsTorrent[];
}

interface YtsResponse {
  data?: {
    movie_count?: number;
    movies?: YtsMovie[];
  };
}

/**
 * YTS API bases, newest first. yts.mx stopped answering in December 2026 and the API announced
 * "Base URL moving to https://movies-api.accel.li/api/v2/"; yts.pw still serves the same API.
 * The first base that answers is remembered for a while so a dead one doesn't cost every search.
 */
export const YTS_BASES = ["https://movies-api.accel.li", "https://yts.pw"];
let preferredBase = 0;
let preferredUntil = 0;

async function ytsList(ctx: SourceContext, term: string, limit: number): Promise<YtsResponse> {
  const now = Date.now();
  const order = now < preferredUntil ? [preferredBase, ...YTS_BASES.keys()] : [...YTS_BASES.keys()];
  let lastError: unknown;
  for (const i of [...new Set(order)]) {
    const url = new URL(`${YTS_BASES[i]}/api/v2/list_movies.json`);
    url.searchParams.set("query_term", term);
    url.searchParams.set("limit", String(limit));
    url.searchParams.set("sort_by", "seeds");
    try {
      const response = await ctx.http.json<YtsResponse>(url.toString(), {
        timeoutMs: 7_000,
        retries: 0,
        signal: ctx.signal,
      });
      preferredBase = i;
      preferredUntil = now + 30 * 60_000;
      return response;
    } catch (error) {
      lastError = error;
      if (ctx.signal?.aborted) break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("YTS unreachable");
}

/** Test hook. */
export function resetYtsBaseForTests(): void {
  preferredBase = 0;
  preferredUntil = 0;
}

/** YTS is a high-quality, keyless movie source with clean metadata. */
export const ytsSource: Source = {
  id: "yts",
  label: "YTS",
  protocol: "torrent",
  supports(query) {
    return query.type === "movie" && !query.adult;
  },
  async search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]> {
    if (ctx.config.torrent?.yts === false) return [];
    const response = await ytsList(ctx, titleOnly(query), Math.min(30, Math.max(10, limit)));
    const movies = response.data?.movies ?? [];
    const out: Candidate[] = [];
    for (const movie of movies) {
      if (!movie.title || !movie.torrents?.length) continue;
      if (query.year && movie.year && Math.abs(query.year - movie.year) > 1) continue;
      for (const torrent of movie.torrents) {
        if (!torrent.hash) continue;
        const candidate = makeTorrentCandidate({
          title: `${movie.title} (${movie.year ?? ""}) ${torrent.quality ?? ""} ${torrent.type ?? ""}`.trim(),
          sourceId: "yts",
          sourceLabel: "YTS",
          hash: torrent.hash,
          size: torrent.size_bytes,
          seeders: torrent.seeds,
          peers: torrent.peers,
          adult: false,
          poster: movie.large_cover_image ?? movie.medium_cover_image ?? movie.cover_image,
          query,
        });
        if (candidate) {
          candidate.year = movie.year ?? candidate.year;
          out.push(candidate);
        }
        if (out.length >= limit) return out;
      }
    }
    return out;
  },
};
