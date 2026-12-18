import type { Candidate, SearchQuery } from "../../core/types.js";
import { looksAdult } from "../../core/title.js";
import type { Source, SourceContext } from "../types.js";
import { isAdultCategory, isVideoCategory, makeTorrentCandidate, searchPhrase, titleOnly } from "./common.js";

interface ApibayRow {
  id?: string;
  name?: string;
  info_hash?: string;
  leechers?: string | number;
  seeders?: string | number;
  size?: string | number;
  num_files?: string | number;
  status?: string;
  added?: string | number;
  category?: string | number;
}

/** The Pirate Bay's public JSON mirror. No key, very fast, broad coverage. */
export const apibaySource: Source = {
  id: "apibay",
  label: "TPB",
  protocol: "torrent",
  supports(query) {
    return Boolean(query.title);
  },
  async search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]> {
    if (ctx.config.torrent?.apibay === false) return [];
    // TPB's search backend stalls on bare common years ("1999" matches a huge number of releases),
    // so search movies by title only (scoring filters the year); series keep SxxExx.
    const q = query.type === "series" ? searchPhrase(query) : titleOnly(query);
    const url = `https://apibay.org/q.php?q=${encodeURIComponent(q)}&cat=0`;
    // One timed attempt: a stalled public source must not spend 2x the timeout inside a stream search.
    const rows = await ctx.http.json<ApibayRow[]>(url, { timeoutMs: 6_000, retries: 0, signal: ctx.signal });
    if (!Array.isArray(rows)) return [];
    const out: Candidate[] = [];
    for (const row of rows) {
      if (!row?.id || String(row.id) === "0" || !row.name) continue;
      const adultCategory = isAdultCategory(row.category);
      if (!isVideoCategory(row.category) && !adultCategory) continue;
      const adult = adultCategory || looksAdult(row.name);
      if (query.adult ? !adult && !adultCategory : adultCategory) continue;
      const candidate = makeTorrentCandidate({
        title: row.name,
        sourceId: "apibay",
        sourceLabel: "TPB",
        hash: row.info_hash,
        size: row.size !== undefined ? Number(row.size) : undefined,
        seeders: row.seeders !== undefined ? Number(row.seeders) : undefined,
        peers: row.leechers !== undefined ? Number(row.leechers) : undefined,
        pubDate: row.added,
        adult,
        query,
        fileCount: row.num_files !== undefined ? Number(row.num_files) : undefined,
      });
      if (candidate) out.push(candidate);
      if (out.length >= limit) break;
    }
    return out;
  },
};
