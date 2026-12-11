import type { AddonMeta, MediaType } from "../core/types.js";
import type { HttpClient } from "../core/http.js";

const BASE = "https://v3-cinemeta.strem.io";

export interface CinemetaMeta {
  id: string;
  type?: string;
  name?: string;
  poster?: string;
  posterShape?: string;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  year?: string;
  runtime?: string;
  genres?: string[];
  imdbRating?: string;
  website?: string;
  videos?: Array<{
    id?: string;
    season?: number;
    episode?: number;
    name?: string;
    released?: string;
    thumbnail?: string;
    overview?: string;
  }>;
}

interface CinemetaResponse {
  meta?: CinemetaMeta;
}

function toMeta(meta: CinemetaMeta): AddonMeta {
  const type: MediaType = meta.type === "series" ? "series" : "movie";
  return {
    id: meta.id,
    type,
    name: meta.name ?? meta.id,
    ...(meta.poster ? { poster: meta.poster } : {}),
    ...(meta.background ? { background: meta.background } : {}),
    ...(meta.logo ? { logo: meta.logo } : {}),
    ...(meta.description ? { description: meta.description } : {}),
    ...(meta.releaseInfo ? { releaseInfo: meta.releaseInfo } : {}),
    ...(meta.year ? { year: meta.year } : {}),
    ...(meta.runtime ? { runtime: meta.runtime } : {}),
    ...(meta.genres?.length ? { genres: meta.genres } : {}),
    ...(meta.website ? { website: meta.website } : {}),
    ...(meta.imdbRating ? { imdbRating: meta.imdbRating } : {}),
    ...(meta.posterShape === "square" || meta.posterShape === "landscape" || meta.posterShape === "poster"
      ? { posterShape: meta.posterShape }
      : {}),
  };
}

export async function fetchCinemetaMeta(
  http: HttpClient,
  type: MediaType,
  id: string,
  signal?: AbortSignal,
): Promise<AddonMeta | undefined> {
  // Stremio series ids may carry ":season:episode"; Cinemeta wants the base id.
  const baseId = id.split(":")[0] ?? id;
  try {
    const response = await http.json<CinemetaResponse>(
      `${BASE}/meta/${type}/${encodeURIComponent(baseId)}.json`,
      { timeoutMs: 9_000, signal },
    );
    return response.meta ? toMeta(response.meta) : undefined;
  } catch {
    return undefined;
  }
}

interface CinemetaCatalogResponse {
  metas?: CinemetaMeta[];
}

export async function searchCinemeta(
  http: HttpClient,
  type: MediaType,
  query: string,
  signal?: AbortSignal,
): Promise<AddonMeta[]> {
  const id = "top";
  const extra = `search=${encodeURIComponent(query)}`;
  try {
    const response = await http.json<CinemetaCatalogResponse>(
      `${BASE}/catalog/${type}/${id}/${extra}.json`,
      { timeoutMs: 9_000, signal },
    );
    return (response.metas ?? []).map(toMeta);
  } catch {
    return [];
  }
}

export async function topCinemeta(
  http: HttpClient,
  type: MediaType,
  signal?: AbortSignal,
): Promise<AddonMeta[]> {
  try {
    const response = await http.json<CinemetaCatalogResponse>(`${BASE}/catalog/${type}/top.json`, {
      timeoutMs: 9_000,
      signal,
    });
    return (response.metas ?? []).map(toMeta);
  } catch {
    return [];
  }
}

export { BASE as CINEMETA_BASE };
