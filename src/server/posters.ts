import type { HttpClient } from "../core/http.js";
import { normalizeText, parseReleaseName } from "../core/title.js";
import type { MediaType } from "../core/types.js";
import { searchCinemeta } from "../meta/cinemeta.js";

/**
 * Posters for mainstream file-search results.
 *
 * A release name ("Boston.Blue.S02E07.1080p.WEB.h264-GRP") is parsed into a title, year and
 * type, matched against Cinemeta (the catalogue Stremio itself uses) and only accepted when the
 * name matches closely and the year agrees, so a wrong poster is rarer than a missing one.
 * Lookups are cached; adult results never get a poster lookup.
 */

export interface PosterQuery {
  title: string;
  year?: number;
  type: MediaType;
}

const TTL_MS = 24 * 60 * 60_000;
const MAX_ENTRIES = 5_000;
export interface TitleMatch {
  poster: string | null;
  /** Cinemeta (IMDb) id of the matched title. */
  id?: string;
}

const cache = new Map<string, { at: number; match: TitleMatch }>();
const inflight = new Map<string, Promise<TitleMatch>>();

/** Where a release name stops being the title: episode, season, year, resolution or source tags. */
const TITLE_END =
  /\b(?:S\d{1,2}(?:E\d{1,3})?|Season\s?\d+|(?:19|20)\d{2}|\d{3,4}p|4K|UHD|WEB(?:-?DL|Rip)?|Blu-?Ray|BDRip|BRRip|HDTV|DVDRip|HDRip|Remux|AMZN|NF|DSNP|HMAX|ATVP|PCOK|PROPER|REPACK|COMPLETE|MULTi)\b/i;

/** Parse a release name into a poster query, or undefined when it does not name a title. */
export function posterQueryFor(releaseName: string): PosterQuery | undefined {
  const parsed = parseReleaseName(releaseName);
  const spaced = releaseName
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/^\[[^\]]*\]\s*/, "")
    .replace(/[._]+/g, " ")
    .trim();
  // Fansub style "Frieren - 12 (1080p)": the number after " - " is the episode.
  const fansub = spaced.match(/^(.+?)\s+-\s+\d{1,4}\b/);
  const cut = spaced.search(TITLE_END);
  const title = (fansub?.[1] ?? (cut > 0 ? spaced.slice(0, cut) : parsed.cleanTitle || spaced))
    .replace(/[\s\-–(]+$/, "")
    .trim();
  if (title.length < 2 || /^\d+$/.test(title)) return undefined;
  // Daily shows are dated ("2026 12 11") rather than numbered.
  const dated = /\b(?:19|20)\d{2} \d{2} \d{2}\b/.test(spaced);
  const series = parsed.season !== undefined || parsed.episode !== undefined || dated || Boolean(fansub);
  return {
    title: title.slice(0, 120),
    ...(parsed.year && !series ? { year: parsed.year } : {}),
    type: series ? "series" : "movie",
  };
}

function keyFor(q: PosterQuery): string {
  return `${q.type}|${normalizeText(q.title)}|${q.year ?? ""}`;
}

function metaYear(value: unknown): number | undefined {
  const match = String(value ?? "").match(/(19|20)\d{2}/);
  return match ? Number(match[0]) : undefined;
}

/** Find a poster URL for the query (cached), or null. */
export async function findPoster(http: HttpClient, q: PosterQuery): Promise<string | null> {
  return (await findTitle(http, q)).poster;
}

/** Match a release to a Cinemeta title (cached): its poster and IMDb id, when the match is close. */
export async function findTitle(http: HttpClient, q: PosterQuery): Promise<TitleMatch> {
  const key = keyFor(q);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.match;
  const pending = inflight.get(key);
  if (pending) return pending;
  const lookup = (async (): Promise<TitleMatch> => {
    let match: TitleMatch = { poster: null };
    try {
      const metas = await searchCinemeta(http, q.type, q.title, AbortSignal.timeout(6_000));
      const wanted = normalizeText(q.title);
      for (const meta of metas.slice(0, 8)) {
        if (normalizeText(meta.name ?? "") !== wanted) continue;
        const year = metaYear(meta.releaseInfo ?? meta.year);
        // Films must agree on the year when both sides have one; series years are ranges.
        if (q.type === "movie" && q.year && year && Math.abs(year - q.year) > 1) continue;
        match = { poster: meta.poster ?? null, ...(meta.id ? { id: meta.id } : {}) };
        break;
      }
    } catch {
      match = { poster: null };
    }
    if (cache.size >= MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { at: Date.now(), match });
    return match;
  })();
  inflight.set(key, lookup);
  try {
    return await lookup;
  } finally {
    inflight.delete(key);
  }
}

/** Test hook. */
export function clearPosterCache(): void {
  cache.clear();
  inflight.clear();
}
