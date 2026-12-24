import type { Config, Logger, MediaType } from "../core/types.js";
import type { HttpClient } from "../core/http.js";
import { containsArabic } from "../core/arabic.js";
import { looksAdult, normalizeText, parseReleaseName } from "../core/title.js";
import { fetchAnimeMetaByMal } from "./anilist.js";
import { fetchCinemetaMeta, searchCinemeta } from "./cinemeta.js";
import { tmdbMetaById } from "./tmdb.js";
import { findTpdbScene } from "../sources/adult/tpdb.js";
import type { AddonMeta } from "../core/types.js";

/** Result of mapping another addon's catalog id to something Quantum can search. */
export interface ResolvedExternalId {
  meta?: AddonMeta;
  title?: string;
  imdbId?: string;
  altTitles?: string[];
  extraTerms?: string[];
  year?: number;
  adult?: boolean;
  animeId?: number;
  source: "imdb" | "tmdb" | "mal" | "slug" | "adult" | "none";
}

export function imdbIdInText(value: string): string | undefined {
  const match = value.match(/tt\d{5,10}/i);
  return match?.[0]?.toLowerCase();
}

/** A TMDB id carried by an alias catalog item (`tmdb:..`, `tarboosh...-d<tmdb id>`). */
export function parseTmdbTarget(id: string, type: MediaType): { kind: "tv" | "movie"; id: number } | undefined {
  const trimmed = id.trim();
  const tv = trimmed.match(/^tmdb:(?:(?:tv|series|show):)?(\d{2,9})$/i);
  if (tv?.[1]) {
    const explicitTv = /^tmdb:(?:tv|series|show):/i.test(trimmed);
    const explicitMovie = /^tmdb:(?:movie|film):/i.test(trimmed);
    return {
      kind: explicitTv ? "tv" : explicitMovie ? "movie" : type === "series" ? "tv" : "movie",
      id: Number(tv[1]),
    };
  }
  const movie = trimmed.match(/^tmdb:(?:movie|film):(\d{2,9})$/i);
  if (movie?.[1]) return { kind: "movie", id: Number(movie[1]) };
  // Tarboosh's item ids embed the TMDB id: tarboosh3939-d252791 (series) / f/m prefixes for films.
  if (/^(?:tarboosh|wixct)/i.test(trimmed)) {
    const suffix = trimmed.match(/[-_:]([a-z]{0,4})(\d{2,9})$/i);
    if (suffix?.[2]) {
      return {
        kind: type === "series" ? "tv" : "movie",
        id: Number(suffix[2]),
      };
    }
  }
  return undefined;
}

export function parseMalId(id: string): number | undefined {
  const match = id.trim().match(/^mal:(\d{1,9})$/i);
  return match?.[1] ? Number(match[1]) : undefined;
}

function decodeBase64Json(value: string): unknown {
  const cleaned = value.trim().replace(/\s+/g, "");
  for (const encoding of ["base64url", "base64"] as const) {
    try {
      return JSON.parse(Buffer.from(cleaned, encoding).toString("utf8"));
    } catch {
      // Try the next base64 alphabet.
    }
  }
  return undefined;
}

/** `jstrm:`/`jstrg:` ids from the TPB Porn addon embed their release JSON (title/hash/url). */
export function titleFromPackedAddonId(id: string): string | undefined {
  const match = id.trim().match(/^jstr(?:m|g):(.+)$/i);
  if (!match?.[1]) return undefined;
  const decoded = decodeBase64Json(match[1]);
  const rows = Array.isArray(decoded) ? decoded : [decoded];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const raw = (row as { t?: unknown }).t;
    if (typeof raw !== "string" || !raw.trim()) continue;
    const title = raw.trim();
    const parsed = parseReleaseName(title);
    const cleaned = parsed.cleanTitle?.trim();
    return cleaned && cleaned.length >= 2 ? cleaned : title;
  }
  return undefined;
}

function adultSceneMeta(
  id: string,
  scene: {
    title: string;
    poster?: string;
    background?: string;
    description?: string;
    year?: number;
    performers: string[];
    site?: string;
    tags: string[];
  },
): AddonMeta {
  const genres = ["Adult", ...(scene.site ? [scene.site] : []), ...scene.tags]
    .filter((value, index, all) => value && all.indexOf(value) === index)
    .slice(0, 6);
  return {
    id,
    type: "movie",
    name: scene.title,
    ...(scene.poster ? { poster: scene.poster } : {}),
    ...(scene.background ? { background: scene.background } : {}),
    ...(scene.description ? { description: scene.description.slice(0, 600) } : {}),
    ...(scene.year ? { year: String(scene.year) } : {}),
    ...(scene.performers.length ? { cast: scene.performers } : {}),
    genres,
    behaviorHints: { adult: true },
  };
}

function decodeId(value: string): string {
  let out = value.replace(/\+/g, " ");
  for (let round = 0; round < 2 && /%[0-9a-fA-F]{2}/.test(out); round++) {
    try {
      const next = decodeURIComponent(out);
      if (next === out) break;
      out = next;
    } catch {
      break;
    }
  }
  return out;
}

const NOISE_SEGMENTS = new Set([
  "addon",
  "adult",
  "akoam",
  "akwam",
  "anilist",
  "arabcity",
  "arabseed",
  "asa",
  "cimaclub",
  "cnc",
  "egybest",
  "embed",
  "fansdb",
  "film",
  "hdtoday",
  "http",
  "https",
  "imdb",
  "javstash",
  "knaben",
  "krmzy",
  "mal",
  "movie",
  "movies",
  "mypornclub",
  "mycima",
  "play",
  "porn",
  "pornrips",
  "porndb",
  "performer",
  "recent",
  "scene",
  "scenes",
  "search",
  "studio",
  "ptube",
  "series",
  "show",
  "stash",
  "stream",
  "stremio",
  "tag",
  "tarboosh",
  "tmdb",
  "topcinema",
  "tpdb",
  "tv",
  "watch",
  "wecima",
  "wixct",
  "xxx",
  "xxxclub",
]);

function cleanDerivedTitle(value: string): string | undefined {
  let title = value.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  // Common Arabic catalog decorations in slugs: "حلم أشرف الموسم الثاني مدبلج".
  title = title
    .replace(
      /(^|\s)الموسم\s+(?:الاول|الأول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر|\d+)(?=\s|$)/g,
      " ",
    )
    .replace(/(^|\s)(?:مدبلج|مدبلجة|مترجم|مترجمة|كامل|كاملة|حصري|اون\s*لاين|أون\s*لاين)(?=\s|$)/g, " ")
    .replace(/\b(?:1080p|720p|480p|2160p|4k|web[- ]?dl|bluray|hdrip|x264|x265|hevc|aac)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Leading Arabic kind words ("مسلسل حكايتنا" -> "حكايتنا").
  title = title.replace(/^(?:مسلسل|مسلسلة|فيلم|برنامج|وثائقي)\s+/u, "").trim();
  if (title.length < 2 || !/\p{L}/u.test(title)) return undefined;
  return title;
}

function titleFromUrlSlugs(value: string): string | undefined {
  for (const match of value.matchAll(/https?:\/\/[^\s#]+/gi)) {
    try {
      const url = new URL(match[0]);
      const segments = url.pathname.split("/").filter(Boolean);
      for (let index = segments.length - 1; index >= 0; index--) {
        const segment = decodeURIComponent(segments[index] ?? "");
        if (!segment || /^\d+$/.test(segment)) continue;
        const title = cleanDerivedTitle(segment.replace(/[-_]+/g, " "));
        if (title) return title;
      }
    } catch {
      // Try the next URL.
    }
  }
  return undefined;
}

function decodeCncPayload(id: string): string | undefined {
  const payload = id.trim().match(/^cnc:([A-Za-z0-9_-]+)/i)?.[1];
  if (!payload) return undefined;
  try {
    const text = Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    return text && !text.includes("\uFFFD") ? text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Human-readable title hidden in another addon's id, e.g.
 * `arabcity:akoam:movie:the-punisher-one-last-kill:https://...` or
 * `krmzy:series~مسلسل-حكايتنا`. Pure opaque ids (`tarboosh3939-d252791`, `tmdb:307825`)
 * return undefined.
 */
export function titleFromCustomId(id: string): string | undefined {
  if (/^quantum:/i.test(id.trim())) return undefined;
  const trimmed = id.trim();
  if (/^cnc:/i.test(trimmed)) {
    const decodedCnc = decodeCncPayload(trimmed);
    const urlTitle = decodedCnc ? titleFromUrlSlugs(decodedCnc) : undefined;
    if (urlTitle) return urlTitle;
  }
  const decoded = decodeId(trimmed);
  if (!decoded) return undefined;
  const parts = decoded.split(":");
  const candidates: Array<{ title: string; score: number }> = [];
  for (let segment of parts) {
    segment = segment.trim();
    if (!segment || /^https?:\/\//i.test(segment) || segment.includes("://") || segment.includes("/")) continue;
    // `krmzy:series~<title>` keeps its title after `~`.
    if (segment.includes("~")) {
      const after = segment.slice(segment.lastIndexOf("~") + 1);
      if (after) segment = after;
    }
    const lower = segment.toLowerCase();
    if (NOISE_SEGMENTS.has(lower)) continue;
    if (/^www\.|^[a-z0-9-]+\.(?:com|net|org|tv|me|xyz|info|co)(?:\/|$)/i.test(segment)) continue;
    const hasSeparator = /[._\-\s]/.test(segment);
    // Opaque ids like d252791, tarboosh3939 or tt32345015 are not titles.
    if (!hasSeparator && /[a-z]\d|\d[a-z]/i.test(segment)) continue;
    if (/^[\d\s._-]+$/.test(segment)) continue;
    if (/^(?:tarboosh|wixct|tmdb|mal|asa|pornrips|porndb|stash|fansdb|tpdb|jstrm|jstrg|pt)[-_]?\d/i.test(segment))
      continue;
    const spaced = segment.replace(/[-_]+/g, " ");
    const rawWords = spaced.split(/\s+/).filter(Boolean);
    if (rawWords.length && rawWords.every((word) => /^(?:[a-z]+\d+|\d+[a-z]+\d*)$/i.test(word))) continue;
    const title = cleanDerivedTitle(spaced);
    if (!title) continue;
    const words = title.split(/\s+/).filter(Boolean);
    const score = words.length * 10 + (containsArabic(title) ? 8 : 0) + Math.min(title.length, 60) / 10;
    candidates.push({ title, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.title;
}

const ADULT_ID_PREFIX =
  /^(?:quantum:(?:a|s|f|w|r):|asa:|pornrips:|porndb:|stash:|javstash:|fansdb:|tpdb:|pt:|jstrm:|jstrg:|xxxclub:|mypornclub:|porn|xxx|adult)/i;

export function adultIdHint(id: string): boolean {
  return ADULT_ID_PREFIX.test(id.trim());
}

function titleMatchScore(query: string, name: string): number {
  const q = normalizeText(query);
  const n = normalizeText(name);
  if (!q || !n) return 0;
  if (q === n) return 100;
  if (n.includes(q) || q.includes(n)) {
    return 60 + (20 * Math.min(q.length, n.length)) / Math.max(q.length, n.length);
  }
  const qTokens = new Set(q.split(" ").filter((token) => token.length > 1));
  const nTokens = new Set(n.split(" ").filter((token) => token.length > 1));
  if (!qTokens.size || !nTokens.size) return 0;
  const overlap = [...qTokens].filter((token) => nTokens.has(token)).length;
  return overlap ? (60 * overlap) / Math.max(qTokens.size, nTokens.size) : 0;
}

function pickCinemetaMatch(results: AddonMeta[], title: string): AddonMeta | undefined {
  let best: AddonMeta | undefined;
  let bestScore = 0;
  for (const result of results.slice(0, 8)) {
    const score = titleMatchScore(title, result.name);
    if (score > bestScore) {
      best = result;
      bestScore = score;
    }
  }
  if (best && bestScore >= 40) return best;
  // Arabic queries are bridged through TMDB/TVDB/elCinema inside searchCinemeta; their returned
  // Cinemeta names are usually Latin, so title matching alone can't score them.
  if (containsArabic(title) && results[0]) return results[0];
  return undefined;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export interface ResolveExternalOptions {
  signal?: AbortSignal;
  logger?: Logger;
}

/**
 * Resolves a catalog item id from another installed addon into metadata Quantum can query.
 * Handles IMDb ids embedded in custom ids, `tmdb:<id>`, Tarboosh ids, `mal:<id>` and readable
 * title slugs (akwam/arabcity/krmzy/...); adult ids stay in the adult pool when enabled.
 */
export async function resolveExternalId(
  config: Config,
  http: HttpClient,
  type: MediaType,
  id: string,
  options: ResolveExternalOptions = {},
): Promise<ResolvedExternalId> {
  const trimmed = id.trim();
  if (!trimmed) return { source: "none" };

  const imdb = imdbIdInText(trimmed);
  if (imdb) {
    const meta = await fetchCinemetaMeta(http, type, imdb, options.signal);
    return {
      meta,
      title: meta?.name,
      imdbId: imdb,
      source: "imdb",
    };
  }

  const malId = parseMalId(trimmed);
  if (malId !== undefined) {
    const meta = await fetchAnimeMetaByMal(http, malId, options.signal);
    if (meta) {
      const animeIdMatch = meta.id.match(/^anilist:(\d+)/);
      return {
        meta,
        title: meta.name,
        ...(meta.id.startsWith("tt") ? { imdbId: meta.id } : {}),
        ...(animeIdMatch?.[1] ? { animeId: Number(animeIdMatch[1]) } : {}),
        source: "mal",
      };
    }
  }

  const tmdb = parseTmdbTarget(trimmed, type);
  if (tmdb) {
    // Tarboosh/Wixct catalogs are Arabic catalogs even when the work is a Turkish original,
    // so ask TMDB for its Arabic title too; it becomes an alias for Arabic-dubbed searches.
    const arabicCatalog = /^(?:tarboosh|wixct)/i.test(trimmed);
    const detail = await tmdbMetaById(http, {
      id: tmdb.id,
      type: tmdb.kind === "tv" ? "series" : "movie",
      ...(config.tmdb?.apiKey ? { apiKey: config.tmdb.apiKey } : {}),
      ...(arabicCatalog ? { language: "ar" } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (detail) {
      const mediaType: MediaType = tmdb.kind === "tv" ? "series" : "movie";
      let meta: AddonMeta | undefined;
      if (detail.imdbId) {
        meta = await fetchCinemetaMeta(http, mediaType, detail.imdbId, options.signal);
      }
      if (!meta) {
        meta = {
          id: detail.imdbId ?? `tmdb:${tmdb.kind === "tv" ? "tv" : "movie"}:${tmdb.id}`,
          type: mediaType,
          name: detail.title,
          ...(detail.poster ? { poster: detail.poster } : {}),
          ...(detail.background ? { background: detail.background } : {}),
          ...(detail.overview ? { description: detail.overview } : {}),
          ...(detail.year ? { year: String(detail.year), releaseInfo: String(detail.year) } : {}),
          ...(detail.genres.length ? { genres: detail.genres } : {}),
          ...(detail.originalLanguage ? { language: detail.originalLanguage } : {}),
          ...(detail.countries?.length ? { country: detail.countries.join(", ") } : {}),
          tmdbId: tmdb.id,
        };
      }
      const aliasNames: string[] = [];
      for (const alias of [detail.title, detail.originalTitle]) {
        const trimmedAlias = alias?.trim();
        if (!trimmedAlias) continue;
        const normalizedAlias = normalizeText(trimmedAlias);
        if (normalizedAlias === normalizeText(meta.name)) continue;
        if (aliasNames.some((existing) => normalizeText(existing) === normalizedAlias)) continue;
        aliasNames.push(trimmedAlias);
      }
      const altTitles = aliasNames.length ? aliasNames : undefined;
      const resolvedImdb = detail.imdbId ?? (meta.id.startsWith("tt") ? meta.id : undefined);
      return {
        meta,
        title: meta.name,
        ...(resolvedImdb ? { imdbId: resolvedImdb } : {}),
        ...(altTitles ? { altTitles } : {}),
        ...(detail.year ? { year: detail.year } : {}),
        ...(detail.adult || adultIdHint(trimmed) ? { adult: true } : {}),
        source: "tmdb",
      };
    }
  }

  const packedTitle = titleFromPackedAddonId(trimmed);
  if (packedTitle) {
    return {
      title: packedTitle,
      adult: true,
      source: "adult",
    };
  }

  const porndb = trimmed.match(/^porndb:(.+)$/i);
  if (porndb?.[1] && config.adult?.tpdb) {
    const sceneId = porndb[1].trim();
    for (const kind of ["scenes", "movies"] as const) {
      const scene = await findTpdbScene(http, config.adult.tpdb, sceneId, kind, options.signal);
      if (!scene) continue;
      const extraTerms = [...scene.performers.slice(0, 2), ...scene.tags.slice(0, 2)];
      return {
        meta: adultSceneMeta(trimmed, scene),
        title: scene.title,
        ...(extraTerms.length ? { extraTerms } : {}),
        adult: true,
        source: "adult",
      };
    }
  }

  const derivedTitle = titleFromCustomId(trimmed);
  const isAdult = adultIdHint(trimmed) || (derivedTitle ? looksAdult(derivedTitle) : false);
  if (derivedTitle) {
    if (!isAdult) {
      const results = await withTimeout(
        searchCinemeta(http, type, derivedTitle, options.signal, {
          ...(config.tmdb?.apiKey ? { tmdbApiKey: config.tmdb.apiKey } : {}),
          ...(config.tvdb?.apiKey ? { tvdbApiKey: config.tvdb.apiKey } : {}),
          ...(config.tvdb?.pin ? { tvdbPin: config.tvdb.pin } : {}),
        }).catch((error) => {
          options.logger?.debug({ err: String(error), id: trimmed }, "custom id metadata search failed");
          return [] as AddonMeta[];
        }),
        7000,
      );
      const best = results ? pickCinemetaMatch(results, derivedTitle) : undefined;
      if (best) {
        let meta = best;
        if (best.id) {
          const full = await fetchCinemetaMeta(http, type, best.id, options.signal);
          if (full) meta = full;
        }
        const imdbId = meta.id.startsWith("tt") ? imdbIdInText(meta.id) : undefined;
        const altTitles = normalizeText(derivedTitle) !== normalizeText(meta.name) ? [derivedTitle] : undefined;
        return {
          meta,
          title: meta.name,
          ...(imdbId ? { imdbId } : {}),
          ...(altTitles ? { altTitles } : {}),
          source: "slug",
        };
      }
    }
    return {
      title: derivedTitle,
      ...(isAdult ? { adult: true } : {}),
      source: "slug",
    };
  }

  return {
    ...(isAdult ? { adult: true } : {}),
    source: "none",
  };
}
