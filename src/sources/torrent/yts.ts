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
    const url = new URL("https://yts.mx/api/v2/list_movies.json");
    url.searchParams.set("query_term", titleOnly(query));
    url.searchParams.set("limit", String(Math.min(30, Math.max(10, limit))));
    url.searchParams.set("sort_by", "seeds");
    const response = await ctx.http.json<YtsResponse>(url.toString(), { timeoutMs: 9_000, signal: ctx.signal });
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
