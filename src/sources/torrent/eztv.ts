import type { Candidate, SearchQuery } from "../../core/types.js";
import type { Source, SourceContext } from "../types.js";
import { createBaseFailover, makeTorrentCandidate, titleOnly } from "./common.js";

interface EztvTorrent {
  title?: string;
  hash?: string;
  magnet_url?: string;
  seeds?: number;
  peers?: number;
  size_bytes?: number;
  season?: string | number;
  episode?: string | number;
  filename?: string;
  episode_url?: string;
  date_released_unix?: number;
}

interface EztvResponse {
  torrents?: EztvTorrent[];
}

/** eztv.re now redirects to eztvx.to; try the new home first and keep the old one as a fallback. */
export const EZTV_BASES = ["https://eztvx.to", "https://eztv.re"];
const eztv = createBaseFailover(EZTV_BASES);

/** Test hook. */
export function resetEztvBaseForTests(): void {
  eztv.reset();
}

/** EZTV provides exact, well-labelled TV episode torrents by IMDb id. */
export const eztvSource: Source = {
  id: "eztv",
  label: "EZTV",
  protocol: "torrent",
  supports(query) {
    return query.type === "series" && !query.adult;
  },
  async search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]> {
    if (ctx.config.torrent?.eztv === false) return [];
    const params: Record<string, string> = { limit: String(Math.min(100, Math.max(30, limit))) };
    if (query.imdbId) params.imdb_id = query.imdbId.replace(/^tt/, "");
    else params.search = titleOnly(query);
    const response = await eztv.json<EztvResponse>(ctx, "/api/get-torrents", params, 9_000);
    const rows = Array.isArray(response.torrents) ? response.torrents : [];
    const out: Candidate[] = [];
    for (const row of rows) {
      if (!row?.hash || !row.title) continue;
      const season = row.season !== undefined ? Number(row.season) : undefined;
      const episode = row.episode !== undefined ? Number(row.episode) : undefined;
      if (query.season !== undefined && season !== undefined && season !== query.season) continue;
      if (query.episode !== undefined && episode !== undefined && episode !== query.episode) continue;
      const candidate = makeTorrentCandidate({
        title: row.title,
        sourceId: "eztv",
        sourceLabel: "EZTV",
        hash: row.hash,
        magnet: row.magnet_url,
        size: row.size_bytes,
        seeders: row.seeds,
        peers: row.peers,
        pubDate: row.date_released_unix,
        adult: false,
        query,
      });
      if (candidate) {
        if (season !== undefined) candidate.season = season;
        if (episode !== undefined) candidate.episode = episode;
        out.push(candidate);
      }
      if (out.length >= limit) return out;
    }
    return out;
  },
};
