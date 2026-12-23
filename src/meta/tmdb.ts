import { createCache, cacheKey } from "../core/cache.js";
import { containsArabic } from "../core/arabic.js";
import type { HttpClient } from "../core/http.js";
import type { MediaType } from "../core/types.js";

/**
 * TMDB title bridge: searches a work's English/Latin/translated names (and original title) in one
 * fast API. Used ahead of elCinema: TMDB is fast and structured, while elCinema remains the
 * fallback for Egyptian transliterations when no TMDB key is configured or TMDB has no match.
 *
 * API key comes from the visitor's Configure profile (`tmdb.apiKey`) or the server environment
 * (`TMDB_API_KEY`). Without a key this module returns empty immediately and the existing
 * Arabic/Franco + elCinema path is untouched.
 */

const BASE = "https://api.themoviedb.org/3";
const REQUEST_TIMEOUT_MS = 3_500;
const TOTAL_TIMEOUT_MS = 5_000;

const namesCache = createCache<string[]>({ max: 600, ttlMs: 6 * 60 * 60_000 });

export interface TmdbLookupOptions {
  title: string;
  type: MediaType;
  imdbId?: string;
  year?: number;
  /** Per-profile TMDB key from Configure; falls back to process.env.TMDB_API_KEY. */
  apiKey?: string;
  signal?: AbortSignal;
  /** Wait at most this long; past it the lookup keeps warming the cache in the background. */
  waitMs?: number;
}

interface TmdbTitle {
  id?: number;
  title?: string;
  original_title?: string;
  name?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
}

interface TmdbFindResponse {
  movie_results?: TmdbTitle[];
  tv_results?: TmdbTitle[];
}

interface TmdbSearchResponse {
  results?: TmdbTitle[];
}

interface TmdbAltResponse {
  titles?: Array<{ iso_3166_1?: string; title?: string }>;
  results?: Array<{ iso_3166_1?: string; title?: string }>;
}

interface TmdbTranslationsResponse {
  translations?: Array<{
    iso_639_1?: string;
    data?: { title?: string; name?: string };
  }>;
}

export function tmdbApiKey(): string | undefined {
  const key = process.env.TMDB_API_KEY?.trim();
  return key || undefined;
}

/** Test hook. */
export function resetTmdbCache(): void {
  namesCache.clear();
}

async function lookupCached(
  key: string,
  options: { signal?: AbortSignal; waitMs?: number },
  lookup: (signal: AbortSignal) => Promise<string[]>,
): Promise<string[]> {
  if (options.signal?.aborted) return [];
  const full = namesCache.getOrSet(key, 6 * 60 * 60_000, async () => {
    const deadline =
      options.waitMs === undefined
        ? AbortSignal.any([AbortSignal.timeout(TOTAL_TIMEOUT_MS), ...(options.signal ? [options.signal] : [])])
        : AbortSignal.timeout(TOTAL_TIMEOUT_MS);
    const value = await lookup(deadline);
    if (deadline.aborted) throw new Error("tmdb lookup timed out");
    return value;
  });
  const safe = full.catch(() => [] as string[]);
  if (options.waitMs === undefined) return safe;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<string[]>((resolve) => {
    timer = setTimeout(() => resolve([]), Math.max(0, options.waitMs ?? 0));
    timer.unref?.();
  });
  try {
    return await Promise.race([safe, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function itemYear(item: TmdbTitle): number | undefined {
  const date = item.release_date ?? item.first_air_date;
  const match = date?.match(/^(\d{4})/);
  return match?.[1] ? Number(match[1]) : undefined;
}

function pickSearchResult(results: TmdbTitle[] | undefined, year?: number): TmdbTitle | undefined {
  const rows = (results ?? []).filter((row) => typeof row.id === "number" && row.id > 0);
  if (!rows.length) return undefined;
  if (year === undefined) return rows[0];
  let best = rows[0];
  let bestDiff = 99;
  for (const row of rows) {
    const rowYear = itemYear(row);
    const diff = rowYear === undefined ? 99 : Math.abs(rowYear - year);
    if (diff < bestDiff) {
      best = row;
      bestDiff = diff;
    }
  }
  return bestDiff <= 1 ? best : undefined;
}

function addRanked(
  english: string[],
  latin: string[],
  other: string[],
  value: string | undefined,
  englishHint: boolean,
): void {
  const trimmed = value?.trim();
  if (!trimmed) return;
  const key = trimmed.toLowerCase();
  if ([...english, ...latin, ...other].some((existing) => existing.toLowerCase() === key)) return;
  if (containsArabic(trimmed)) other.push(trimmed);
  else if (englishHint) english.push(trimmed);
  else latin.push(trimmed);
}

/** Builds the alias list from a TMDB work and its alternative-title/translation payloads. */
export function collectTmdbNames(
  work: TmdbTitle | undefined,
  alt: TmdbAltResponse | undefined,
  translations: TmdbTranslationsResponse | undefined,
): string[] {
  const english: string[] = [];
  const latin: string[] = [];
  const other: string[] = [];
  if (work) {
    addRanked(english, latin, other, work.title ?? work.name, true);
    addRanked(english, latin, other, work.original_title ?? work.original_name, false);
  }
  const altRows = [...(alt?.titles ?? []), ...(alt?.results ?? [])];
  for (const row of altRows) {
    if (typeof row.title !== "string") continue;
    const country = row.iso_3166_1 ?? "";
    const englishHint = ["US", "GB", "AU", "CA", "NZ", "IE"].includes(country);
    addRanked(english, latin, other, row.title, englishHint);
  }
  for (const row of translations?.translations ?? []) {
    const title = row.data?.title ?? row.data?.name;
    if (typeof title !== "string") continue;
    addRanked(english, latin, other, title, (row.iso_639_1 ?? "").toLowerCase() === "en");
  }
  return [...english, ...latin, ...other].slice(0, 8);
}

/**
 * Alternative titles of one work, best first: English/Latin spellings first, then Arabic/other
 * names (including the original title when it differs from the search title).
 */
export async function tmdbAlternativeTitles(http: HttpClient, options: TmdbLookupOptions): Promise<string[]> {
  const apiKey = options.apiKey?.trim() || tmdbApiKey();
  const title = options.title.trim();
  if (!apiKey || (!title && !options.imdbId)) return [];
  const imdb = options.imdbId?.trim().split(":")[0];
  const key = cacheKey([
    "tmdb",
    options.type,
    imdb && /^tt\d+$/.test(imdb) ? imdb.toLowerCase() : title.toLowerCase(),
    options.year,
  ]);
  return lookupCached(key, options, async (signal) => {
    const request = { timeoutMs: REQUEST_TIMEOUT_MS, retries: 0, signal };
    const kind = options.type === "series" ? "tv" : "movie";
    let work: TmdbTitle | undefined;
    if (imdb && /^tt\d+$/.test(imdb)) {
      const find = await http.json<TmdbFindResponse>(
        `${BASE}/find/${encodeURIComponent(imdb)}?api_key=${encodeURIComponent(apiKey)}&external_source=imdb_id&language=en-US`,
        request,
      );
      const rows = options.type === "series" ? find.tv_results : find.movie_results;
      work = rows?.find((row) => typeof row.id === "number" && row.id > 0);
    } else if (title) {
      const params = new URLSearchParams({
        api_key: apiKey,
        query: title,
        language: "en-US",
        include_adult: "false",
        page: "1",
      });
      if (options.year !== undefined) {
        params.set(options.type === "series" ? "first_air_date_year" : "year", String(options.year));
      }
      const search = await http.json<TmdbSearchResponse>(`${BASE}/search/${kind}?${params.toString()}`, request);
      work = pickSearchResult(search.results, options.year);
    }
    if (!work?.id) return [];
    const path = `${BASE}/${kind === "tv" ? `tv/${work.id}` : `movie/${work.id}`}`;
    const [alt, translations] = await Promise.allSettled([
      http.json<TmdbAltResponse>(`${path}/alternative_titles?api_key=${encodeURIComponent(apiKey)}`, request),
      http.json<TmdbTranslationsResponse>(`${path}/translations?api_key=${encodeURIComponent(apiKey)}`, request),
    ]);
    return collectTmdbNames(
      work,
      alt.status === "fulfilled" ? alt.value : undefined,
      translations.status === "fulfilled" ? translations.value : undefined,
    );
  });
}

export interface TmdbSearchOptions {
  type: MediaType;
  /** Per-profile TMDB key from Configure; falls back to process.env.TMDB_API_KEY. */
  apiKey?: string;
  signal?: AbortSignal;
  waitMs?: number;
}

/**
 * Titles found by a TMDB search query (e.g. an Arabic catalog search): English/Latin spellings
 * first, then the original title when it differs. Used to ask Cinemeta for the Latin title too.
 */
export async function tmdbSearchTitles(http: HttpClient, query: string, options: TmdbSearchOptions): Promise<string[]> {
  const apiKey = options.apiKey?.trim() || tmdbApiKey();
  const trimmed = query.trim();
  if (!apiKey || !trimmed) return [];
  const key = cacheKey(["tmdb-search", options.type, trimmed.toLowerCase()]);
  return lookupCached(key, options, async (signal) => {
    const kind = options.type === "series" ? "tv" : "movie";
    const params = new URLSearchParams({
      api_key: apiKey,
      query: trimmed,
      language: "en-US",
      include_adult: "false",
      page: "1",
    });
    const body = await http.json<TmdbSearchResponse>(`${BASE}/search/${kind}?${params.toString()}`, {
      timeoutMs: REQUEST_TIMEOUT_MS,
      retries: 0,
      signal,
    });
    const english: string[] = [];
    const latin: string[] = [];
    const other: string[] = [];
    for (const row of (body.results ?? []).slice(0, 8)) {
      addRanked(english, latin, other, row.title ?? row.name, true);
      addRanked(english, latin, other, row.original_title ?? row.original_name, false);
    }
    return [...english, ...latin, ...other].slice(0, 6);
  });
}
