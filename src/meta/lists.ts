import { createCache, cacheKey } from "../core/cache.js";
import type { HttpClient } from "../core/http.js";
import type { AddonMeta, Config, ListCatalogConfig, MediaType } from "../core/types.js";

/**
 * Lists as Stremio catalogs: public Trakt lists and MDBList lists become rows in Stremio. Items
 * are IMDb ids, so Stremio fills in details from Cinemeta; posters come from Metahub, the image
 * service Stremio itself uses. Each user brings their own Trakt client id or MDBList API key.
 */

const TRAKT = "https://api.trakt.tv";
const MDBLIST = "https://api.mdblist.com";
const TTL_MS = 30 * 60_000;

export interface ListItem {
  imdbId: string;
  type: MediaType;
  name: string;
  year?: number;
}

const cache = createCache<ListItem[]>({ max: 500, ttlMs: TTL_MS });

/**
 * Turn what a user pasted into a list reference: a Trakt or MDBList URL, `user/list-slug`, or an
 * MDBList numeric id. Returns undefined when it cannot be one.
 */
export function parseListRef(source: ListCatalogConfig["source"], input: string): string | undefined {
  const text = input.trim();
  if (!text) return undefined;
  let path = text;
  try {
    const url = new URL(text);
    path = url.pathname;
  } catch {
    // Not a URL: a bare reference.
  }
  const parts = path
    .split("/")
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part; // A stray "%" is just an invalid reference, not a server error.
      }
    });
  if (source === "trakt") {
    // trakt.tv/users/<user>/lists/<slug> or /users/<user>/watchlist, or "<user>/<slug>".
    const users = parts.indexOf("users");
    const rest = users >= 0 ? parts.slice(users + 1) : parts;
    const user = rest[0];
    const slug = rest[1] === "lists" ? rest[2] : rest[1];
    if (!user || !slug) return undefined;
    if (!/^[\w.-]{1,64}$/.test(user) || !/^[\w.-]{1,120}$/.test(slug)) return undefined;
    return `${user}/${slug}`;
  }
  // mdblist.com/lists/<user>/<list>, "<user>/<list>" or a numeric id.
  const lists = parts.indexOf("lists");
  const rest = lists >= 0 ? parts.slice(lists + 1) : parts;
  if (rest.length === 1 && /^\d{1,12}$/.test(rest[0] ?? "")) return rest[0];
  const [user, list] = rest;
  if (!user || !list || !/^[\w.-]{1,64}$/.test(user) || !/^[\w.-]{1,120}$/.test(list)) return undefined;
  return `${user}/${list}`;
}

export function listKey(config: Config, source: ListCatalogConfig["source"]): string | undefined {
  return source === "trakt" ? config.listKeys?.trakt : config.listKeys?.mdblist;
}

interface TraktEntry {
  type?: string;
  movie?: { title?: string; year?: number; ids?: { imdb?: string } };
  show?: { title?: string; year?: number; ids?: { imdb?: string } };
}

interface MdbEntry {
  imdb_id?: string;
  title?: string;
  release_year?: number;
  mediatype?: string;
}

function imdb(value: unknown): string | undefined {
  return typeof value === "string" && /^tt\d{5,10}$/.test(value) ? value : undefined;
}

async function traktItems(http: HttpClient, ref: string, clientId: string, signal?: AbortSignal): Promise<ListItem[]> {
  const [user, slug] = ref.split("/");
  const path =
    slug === "watchlist"
      ? `/users/${encodeURIComponent(user ?? "")}/watchlist/movies,shows`
      : // List items take singular types; the watchlist endpoint takes plural ones.
        `/users/${encodeURIComponent(user ?? "")}/lists/${encodeURIComponent(slug ?? "")}/items/movie,show`;
  const entries = await http.json<TraktEntry[]>(`${TRAKT}${path}`, {
    headers: { "trakt-api-version": "2", "trakt-api-key": clientId, "content-type": "application/json" },
    timeoutMs: 12_000,
    signal,
  });
  const out: ListItem[] = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const item = entry.movie ?? entry.show;
    const id = imdb(item?.ids?.imdb);
    if (!item || !id) continue;
    out.push({
      imdbId: id,
      type: entry.show ? "series" : "movie",
      name: item.title ?? id,
      ...(item.year ? { year: item.year } : {}),
    });
  }
  return out;
}

async function mdblistItems(http: HttpClient, ref: string, apiKey: string, signal?: AbortSignal): Promise<ListItem[]> {
  const path = /^\d+$/.test(ref)
    ? `/lists/${ref}/items`
    : `/lists/${ref
        .split("/")
        .map((p) => encodeURIComponent(p))
        .join("/")}/items`;
  const url = new URL(`${MDBLIST}${path}`);
  url.searchParams.set("apikey", apiKey);
  url.searchParams.set("limit", "1000");
  const data = await http.json<MdbEntry[] | { movies?: MdbEntry[]; shows?: MdbEntry[] }>(url.toString(), {
    timeoutMs: 12_000,
    signal,
  });
  const entries = Array.isArray(data)
    ? data
    : [
        ...(data?.movies ?? []).map((m) => ({ ...m, mediatype: m.mediatype ?? "movie" })),
        ...(data?.shows ?? []).map((s) => ({ ...s, mediatype: s.mediatype ?? "show" })),
      ];
  const out: ListItem[] = [];
  for (const entry of entries) {
    const id = imdb(entry.imdb_id);
    if (!id) continue;
    out.push({
      imdbId: id,
      type: entry.mediatype === "show" ? "series" : "movie",
      name: entry.title ?? id,
      ...(entry.release_year ? { year: entry.release_year } : {}),
    });
  }
  return out;
}

/** All items of a list (cached for 30 minutes per list and key). */
export async function listItems(
  http: HttpClient,
  list: ListCatalogConfig,
  key: string,
  signal?: AbortSignal,
): Promise<ListItem[]> {
  return cache.getOrSet(cacheKey(["list", list.source, list.id, key]), TTL_MS, () =>
    list.source === "trakt" ? traktItems(http, list.id, key, signal) : mdblistItems(http, list.id, key, signal),
  );
}

export function listMetas(items: ListItem[], type: MediaType): AddonMeta[] {
  return items
    .filter((item) => item.type === type)
    .map((item) => ({
      id: item.imdbId,
      type: item.type,
      name: item.name,
      poster: `https://images.metahub.space/poster/medium/${item.imdbId}/img`,
      ...(item.year ? { releaseInfo: String(item.year) } : {}),
    }));
}

/** Test hook. */
export function clearListCache(): void {
  cache.clear();
}
