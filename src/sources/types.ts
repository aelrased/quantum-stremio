import type { Candidate, Config, Logger, MediaType, Protocol, SearchQuery } from "../core/types.js";
import type { HttpClient } from "../core/http.js";

export interface SourceContext {
  config: Config;
  http: HttpClient;
  logger: Logger;
  baseUrl: string;
  signal?: AbortSignal;
}

export interface Source {
  id: string;
  label: string;
  protocol: Extract<Protocol, "torrent" | "nzb" | "web">;
  adultOnly?: boolean;
  supports(query: SearchQuery): boolean;
  search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]>;
}

export interface AdultScene {
  provider: "tpdb" | "stashdb" | "fansdb" | "web";
  /** Full addon meta id, e.g. quantum:a:tpdb:scene:<uuid>. */
  id: string;
  title: string;
  date?: string;
  year?: number;
  poster?: string;
  background?: string;
  description?: string;
  performers: string[];
  site?: string;
  tags: string[];
  durationMinutes?: number;
  /** Direct scene trailer, when the metadata provider has one. */
  trailer?: string;
  /** Provider rating, 0–10. */
  rating?: number;
  url?: string;
  webUrl?: string;
  extractor?: string;
  /** For web scenes, the direct page can be resolved by yt-dlp. */
  protocol: "web" | "metadata";
}

export interface AdultProvider {
  id: "tpdb" | "stashdb" | "fansdb" | "web";
  label: string;
  enabled(config: Config): boolean;
  search(query: string, ctx: SourceContext, limit: number): Promise<AdultScene[]>;
  find?(metaId: string, ctx: SourceContext): Promise<AdultScene | undefined>;
  recent?(ctx: SourceContext, limit: number, genre?: string, page?: number): Promise<AdultScene[]>;
}

export function isAdultType(type: MediaType): boolean {
  return type === "movie";
}
