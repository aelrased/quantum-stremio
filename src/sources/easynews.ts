import { encodeBasic } from "../core/http.js";
import { parseReleaseName, seasonEpisodeLabel } from "../core/title.js";
import type { Candidate, EasynewsConfig, SearchQuery } from "../core/types.js";
import type { Source, SourceContext } from "./types.js";

/**
 * Easynews: a Usenet provider with its own search engine and HTTPS streaming, so it needs neither
 * an indexer nor a debrid account. Results are `web` candidates whose URL is the Easynews download
 * link; playback goes through Quantum's proxy, which adds the user's login as a header, so the
 * password never reaches the player.
 */

const SEARCH_URL = "https://members.easynews.com/2.0/search/solr-search/advanced";
const VIDEO_EXTENSIONS = "m4v,mov,avi,mpg,mpeg,mp4,mkv,wmv,ts,webm";

interface EasynewsItem {
  /** Post hash. */
  "0"?: string;
  /** Size, formatted ("1.4 GB"). */
  "4"?: string;
  /** File name without extension. */
  "10"?: string;
  /** Extension with the dot (".mkv"). */
  "11"?: string;
  /** Duration ("1h:52m:10s"). */
  "14"?: string;
  rawSize?: number;
  passwd?: boolean;
  virus?: boolean;
  type?: string;
}

interface EasynewsResponse {
  data?: EasynewsItem[];
  downURL?: string;
  dlFarm?: string;
  dlPort?: number | string;
}

export function easynewsAuth(account: EasynewsConfig): Record<string, string> {
  return { authorization: encodeBasic(account.username, account.password) };
}

export function isEasynewsUrl(url: string): boolean {
  try {
    return new URL(url).hostname === "members.easynews.com";
  } catch {
    return false;
  }
}

function searchTerms(query: SearchQuery): string {
  if (query.type === "series" && query.season !== undefined) {
    return `${query.title} ${seasonEpisodeLabel(query.season, query.episode)}`;
  }
  return query.year ? `${query.title} ${query.year}` : query.title;
}

function durationSeconds(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const h = Number(value.match(/(\d+)h/)?.[1] ?? 0);
  const m = Number(value.match(/(\d+)m/)?.[1] ?? 0);
  const s = Number(value.match(/(\d+)s/)?.[1] ?? 0);
  const total = h * 3600 + m * 60 + s;
  return total > 0 ? total : undefined;
}

export const easynewsSource: Source = {
  id: "easynews",
  label: "Easynews",
  protocol: "web",
  supports(query) {
    return !query.adult && Boolean(query.title);
  },
  async search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]> {
    const account = ctx.config.easynews;
    if (!account) return [];
    const url = new URL(SEARCH_URL);
    const params: Record<string, string> = {
      st: "adv",
      sb: "1",
      fex: VIDEO_EXTENSIONS,
      "fty[]": "VIDEO",
      spamf: "1",
      u: "1",
      gx: "1",
      pno: "1",
      sS: "3",
      s1: "relevance",
      s1d: "-",
      pby: String(Math.min(100, Math.max(10, limit * 2))),
      gps: searchTerms(query),
    };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const data = await ctx.http.json<EasynewsResponse>(url.toString(), {
      headers: { ...easynewsAuth(account), accept: "application/json" },
      timeoutMs: 12_000,
      signal: ctx.signal,
    });
    const base = (data.downURL ?? "https://members.easynews.com/dl").replace(/\/+$/, "");
    const farm = data.dlFarm ?? "auto";
    const port = String(data.dlPort ?? 443);
    const out: Candidate[] = [];
    for (const item of data.data ?? []) {
      const hash = item["0"];
      const name = item["10"];
      const ext = item["11"] ?? ".mkv";
      if (!hash || !name || item.passwd || item.virus) continue;
      if (item.type && item.type.toUpperCase() !== "VIDEO") continue;
      const seconds = durationSeconds(item["14"]);
      // Trailers and samples are short; a real episode is at least ~10 minutes.
      if ((seconds !== undefined && seconds < 600) || /\bsample\b/i.test(name)) continue;
      const minutes = seconds ? Math.round(seconds / 60) : undefined;
      const title = `${name}${ext}`;
      const webUrl = `${base}/${encodeURIComponent(farm)}/${encodeURIComponent(port)}/${encodeURIComponent(hash + ext)}/${encodeURIComponent(title)}`;
      if (!isEasynewsUrl(webUrl)) continue;
      out.push({
        key: `easynews:${hash}`,
        title,
        parsed: parseReleaseName(title),
        protocol: "web",
        sourceId: "easynews",
        sourceLabel: "Easynews",
        webUrl,
        direct: true,
        ...(item.rawSize ? { size: item.rawSize } : {}),
        ...(minutes ? { durationMinutes: minutes } : {}),
      });
      if (out.length >= limit) break;
    }
    return out;
  },
};
