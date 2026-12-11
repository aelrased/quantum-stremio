import type { Candidate, SearchQuery } from "../../core/types.js";
import { looksAdult } from "../../core/title.js";
import type { Source, SourceContext } from "../types.js";
import { makeTorrentCandidate, searchPhrase } from "./common.js";

interface TorrentsCsvRow {
  infohash?: string;
  name?: string;
  size_bytes?: number;
  created_unix?: number;
  seeders?: number;
  leechers?: number;
}

interface TorrentsCsvResponse {
  torrents?: TorrentsCsvRow[];
}

/** A large, free, keyless torrent search index with fast JSON responses. */
export const torrentsCsvSource: Source = {
  id: "torrentscsv",
  label: "TorrentsCSV",
  protocol: "torrent",
  supports(query) {
    return Boolean(query.title);
  },
  async search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]> {
    if (ctx.config.torrent?.torrentscsv === false) return [];
    const url = `https://torrents-csv.com/service/search?q=${encodeURIComponent(searchPhrase(query))}&size=${Math.min(100, Math.max(20, limit))}`;
    const response = await ctx.http.json<TorrentsCsvResponse>(url, { timeoutMs: 9_000, signal: ctx.signal });
    const rows = Array.isArray(response.torrents) ? response.torrents : [];
    const out: Candidate[] = [];
    for (const row of rows) {
      if (!row?.infohash || !row.name) continue;
      const adult = looksAdult(row.name);
      if (query.adult ? !adult : adult) continue;
      const candidate = makeTorrentCandidate({
        title: row.name,
        sourceId: "torrentscsv",
        sourceLabel: "TorrentsCSV",
        hash: row.infohash,
        size: row.size_bytes,
        seeders: row.seeders,
        peers: row.leechers,
        pubDate: row.created_unix,
        adult,
        query,
      });
      if (candidate) out.push(candidate);
      if (out.length >= limit) break;
    }
    return out;
  },
};
