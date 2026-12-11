export const DEBRID_IDS = [
  "realdebrid",
  "torbox",
  "alldebrid",
  "offcloud",
  "debridlink",
] as const;

export type DebridId = (typeof DEBRID_IDS)[number];

export const MEDIA_TYPES = ["movie", "series"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export type Protocol = "torrent" | "nzb" | "web";

export interface DebridKeys {
  realdebrid?: string;
  torbox?: string;
  alldebrid?: string;
  offcloud?: string;
  debridlink?: string;
}

export interface NewznabIndexerConfig {
  name: string;
  url: string;
  key: string;
  /** Newznab category ids, e.g. [2000, 5000]. Empty = all. */
  categories?: number[];
}

export interface ProwlarrConfig {
  url: string;
  key: string;
  /** Optional indexer ids to restrict the search. */
  indexerIds?: number[];
}

export interface WebAdultConfig {
  enabled?: boolean;
  /** Supported: pornhub, xvideos, xhamster, eporner, spankbang. */
  sites?: string[];
  maxPerSite?: number;
}

export interface AdultConfig {
  tpdb?: string;
  stashdb?: {
    url?: string;
    key?: string;
  };
  web?: WebAdultConfig;
  /** Also run the adult sources for ordinary movie/series searches. */
  showInMain?: boolean;
}

export interface TorrentSourcesConfig {
  apibay?: boolean;
  knaben?: boolean;
  yts?: boolean;
  eztv?: boolean;
  torrentscsv?: boolean;
}

export interface FiltersConfig {
  /** Maximum number of stream entries returned. */
  maxResults?: number;
  /** Maximum candidates per source before ranking. */
  maxPerSource?: number;
  minSeeders?: number;
  minSizeMB?: number;
  maxSizeGB?: number;
  /** Preferred qualities, best first. */
  qualities?: string[];
  /** Drop CAM / TS rips. */
  excludeCam?: boolean;
  /** Only return candidates confirmed cached by a debrid service. */
  requireCached?: boolean;
  /** Cache-check budget in milliseconds. */
  cacheCheckTimeoutMs?: number;
}

export interface PlaybackConfig {
  /** Add a second "Download" stream for each result. */
  downloads?: boolean;
  /**
   * auto   = redirect to debrid CDN links, proxy web links only
   * always = proxy every playable link
   * never  = redirect everything
   */
  proxy?: "auto" | "always" | "never";
  /** Total budget for materialising an uncached torrent, in milliseconds. */
  resolveTimeoutMs?: number;
}

export interface Config {
  v: 1;
  name?: string;
  /** Use the server's env-configured keys/indexers for anything left blank. */
  useServerKeys?: boolean;
  publicUrl?: string;
  debrid: DebridKeys;
  debridOrder?: DebridId[];
  torrent: TorrentSourcesConfig;
  newznab?: NewznabIndexerConfig[];
  prowlarr?: ProwlarrConfig;
  adult?: AdultConfig;
  filters?: FiltersConfig;
  playback?: PlaybackConfig;
}

export interface SearchQuery {
  type: MediaType;
  title: string;
  year?: number;
  season?: number;
  episode?: number;
  imdbId?: string;
  tvdbId?: string;
  adult?: boolean;
  performers?: string[];
  site?: string;
  /** Extra search terms that should not dominate title matching. */
  extraTerms?: string[];
}

export interface ParsedRelease {
  title: string;
  cleanTitle: string;
  year?: number;
  season?: number;
  episode?: number;
  episodeEnd?: number;
  isPack?: boolean;
  quality?: string;
  source?: string;
  codec?: string;
  audio?: string;
  group?: string;
  adult?: boolean;
  cam?: boolean;
  threeD?: boolean;
}

export interface Candidate {
  /** Stable within a search; the dedupe key. */
  key: string;
  title: string;
  parsed: ParsedRelease;
  protocol: Protocol;
  sourceId: string;
  sourceLabel: string;
  infoHash?: string;
  magnet?: string;
  nzbUrl?: string;
  /** Headers required to fetch the NZB file. */
  nzbHeaders?: Record<string, string>;
  webUrl?: string;
  webExtractor?: string;
  size?: number;
  seeders?: number;
  peers?: number;
  pubDate?: string;
  adult?: boolean;
  year?: number;
  season?: number;
  episode?: number;
  poster?: string;
  background?: string;
  description?: string;
  performers?: string[];
  site?: string;
  tags?: string[];
  metadataId?: string;
  /** Debrid providers that reported this candidate as cached. */
  cachedBy?: DebridId[];
  score?: number;
  coverage?: number;
  /** Index of the video file inside the torrent, when known (P2P). */
  fileIdx?: number;
  /** Number of files in the torrent, when known. */
  fileCount?: number;
}

export interface CachedFile {
  id?: string | number;
  name: string;
  size?: number;
}

export interface CachedResult {
  cached: boolean;
  files?: CachedFile[];
  providerFileId?: string | number;
  torrentId?: string | number;
}

export interface ResolveRequest {
  candidate: Candidate;
  query: SearchQuery;
  timeoutMs: number;
  clientIp?: string;
  /** Public base URL of this addon, used for NZB hand-off. */
  baseUrl: string;
}

export interface ResolvedLink {
  url: string;
  filename?: string;
  size?: number;
  /** Headers the player must send (web sources). */
  headers?: Record<string, string>;
  /** Force our HLS rewriting proxy. */
  hls?: boolean;
  provider?: DebridId;
}

export interface AddonMeta {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  posterShape?: "poster" | "square" | "landscape";
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  year?: string;
  runtime?: string;
  genres?: string[];
  website?: string;
  imdbRating?: string;
  behaviorHints?: Record<string, unknown>;
}

export interface AddonStream {
  name: string;
  title: string;
  url?: string;
  infoHash?: string;
  fileIdx?: number;
  sources?: string[];
  behaviorHints?: Record<string, unknown>;
}

export interface Manifest {
  id: string;
  version: string;
  name: string;
  description: string;
  logo?: string;
  background?: string;
  types: string[];
  resources: Array<{
    name: string;
    types: string[];
    idPrefixes?: string[];
  }>;
  catalogs: Array<{
    type: string;
    id: string;
    name: string;
    extra?: Array<{
      name: string;
      isRequired?: boolean;
      options?: string[];
    }>;
    genres?: string[];
  }>;
  idPrefixes?: string[];
  behaviorHints?: Record<string, unknown>;
}

export interface CatalogRequest {
  type: MediaType;
  id: string;
  search?: string;
  genre?: string;
  skip?: number;
}

export interface Logger {
  debug(obj: unknown, msg?: string): void;
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
  child(bindings: Record<string, unknown>): Logger;
}
