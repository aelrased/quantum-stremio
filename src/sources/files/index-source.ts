import { parseReleaseName } from "../../core/title.js";
import type { Candidate, Config, SearchQuery } from "../../core/types.js";
import { configuredDebrids } from "../../core/config.js";
import { DEBRID_ONLY_HOSTERS, hosterPlayable, type HosterId } from "../hosters/index.js";
import type { Source, SourceContext } from "../types.js";
import { type FileIndexEntry, loadFileIndex, searchFileIndex } from "./index-store.js";
import { safeIndexEntries } from "./safety.js";

/**
 * Streams from the local file-host index.
 *
 * Mainstream film and TV releases the indexer collected (Rapidgator, Nitroflare, DDownload,
 * FileJoker, K2S…) appear next to torrents in Stremio. Premium hosts only play through a debrid
 * account, so the source runs only when the user configured one, and it only offers entries that
 * pass safe-mode classification (adult releases stay in the opt-in adult catalogs).
 */

const PLAYABLE_HOSTS = new Set<HosterId>([
  ...DEBRID_ONLY_HOSTERS,
  "filejoker",
  "keep2share",
  "tezfiles",
  "gofile",
  "pixeldrain",
  "bunkr",
  "turbo",
]);

let cache: { at: number; entries: FileIndexEntry[] } | undefined;

async function entries(): Promise<FileIndexEntry[]> {
  if (cache && Date.now() - cache.at < 60_000) return cache.entries;
  const state = await loadFileIndex();
  cache = { at: Date.now(), entries: state.entries };
  return state.entries;
}

/** Test hook. */
export function resetIndexSourceCache(): void {
  cache = undefined;
}

export function indexStreamsEnabled(config: Config): boolean {
  if (config.files?.enabled === false || config.files?.streams === false) return false;
  if (configuredDebrids(config).length > 0) return true;
  // A host login is enough for its links, and keyless hosts need nothing at all.
  const hosters = config.files?.hosters;
  return Boolean(
    (hosters?.filejoker?.user && hosters.filejoker.password) ||
      hosters?.filejoker?.apiKey ||
      (hosters?.keep2share?.user && hosters.keep2share.password) ||
      (hosters?.tezfiles?.user && hosters.tezfiles.password),
  );
}

/** Split or packed archives (".part1.rar", ".zip") download fine but cannot stream. */
export function isArchive(entry: Pick<FileIndexEntry, "title" | "url">): boolean {
  const name = `${entry.title} ${entry.url}`.toLowerCase();
  return /\.(?:rar|zip|7z|r\d{2})(?:\.html?)?(?:\s|$)|\bpart\d+[ .]rar\b/.test(name);
}

function matches(entry: FileIndexEntry, query: SearchQuery): boolean {
  if (isArchive(entry)) return false;
  const parsed = parseReleaseName(entry.title);
  if (query.type === "series") {
    if (query.season === undefined) return true;
    if (parsed.season !== undefined && parsed.season !== query.season) return false;
    if (query.episode !== undefined && parsed.episode !== undefined && parsed.episode !== query.episode) return false;
    return parsed.season !== undefined;
  }
  // Films: an episode marker means it is not the film.
  if (parsed.season !== undefined || parsed.episode !== undefined) return false;
  if (query.year !== undefined && parsed.year !== undefined && Math.abs(parsed.year - query.year) > 1) return false;
  return true;
}

export const indexSource: Source = {
  id: "index",
  label: "Index",
  protocol: "web",
  supports(query) {
    return !query.anime && Boolean(query.title);
  },
  async search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]> {
    if (!indexStreamsEnabled(ctx.config)) return [];
    let pool: FileIndexEntry[];
    try {
      // Adult metadata scenes can be matched against the full index; safe searches stay in the
      // safe subset. The hoster check still decides whether this visitor can open the link.
      pool = query.adult ? await entries() : safeIndexEntries(await entries());
    } catch {
      return [];
    }
    const hits = searchFileIndex(pool, query.title, { limit: 200, minCoverage: 0.75 })
      .filter((entry) => PLAYABLE_HOSTS.has(entry.hoster as HosterId))
      // Only links this visitor can actually open: their debrid account or their host login.
      .filter((entry) => hosterPlayable(entry.hoster, ctx.config))
      .filter((entry) => matches(entry, query))
      .slice(0, Math.max(1, limit));
    return hits.map(
      (entry): Candidate => ({
        key: `web:${entry.url}`,
        title: entry.title,
        parsed: parseReleaseName(entry.title),
        protocol: "web",
        sourceId: "index",
        sourceLabel: "Index",
        webUrl: entry.url,
        hoster: entry.hoster,
        webExtractor: entry.hoster,
        ...(query.adult ? { adult: true } : {}),
      }),
    );
  },
};
