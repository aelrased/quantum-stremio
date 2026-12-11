import {
  DEBRID_IDS,
  type AdultConfig,
  type Config,
  type DebridId,
  type DebridKeys,
  type FiltersConfig,
  type NewznabIndexerConfig,
  type PlaybackConfig,
  type ProwlarrConfig,
  type TorrentSourcesConfig,
  type WebAdultConfig,
} from "./types.js";

export const CONFIG_VERSION = 1;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export const DEFAULT_DEBRID_ORDER: DebridId[] = [
  "realdebrid",
  "torbox",
  "alldebrid",
  "debridlink",
  "offcloud",
];

export const DEFAULT_TORRENT_SOURCES: Required<TorrentSourcesConfig> = {
  apibay: true,
  knaben: true,
  torrentscsv: true,
  yts: true,
  eztv: true,
};

export const DEFAULT_FILTERS: Required<FiltersConfig> = {
  maxResults: 50,
  maxPerSource: 40,
  minSeeders: 1,
  minSizeMB: 40,
  maxSizeGB: 200,
  qualities: ["2160p", "1080p", "720p", "480p"],
  excludeCam: true,
  requireCached: false,
  cacheCheckTimeoutMs: 3000,
};

export const DEFAULT_PLAYBACK: Required<PlaybackConfig> = {
  downloads: true,
  proxy: "auto",
  resolveTimeoutMs: 75000,
};

const ADULT_SITES = ["pornhub", "xvideos", "xhamster", "eporner", "spankbang"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown, max = 4096): string | undefined {
  if (typeof value !== "string") return undefined;
  const out = value.trim();
  if (!out) return undefined;
  return out.slice(0, max);
}

function cleanKey(value: unknown): string | undefined {
  const out = cleanString(value, 512);
  if (!out) return undefined;
  // Keys are opaque but must not contain whitespace-only nonsense.
  return out.replace(/\s+/g, "");
}

function cleanUrl(value: unknown, name: string): string | undefined {
  const raw = cleanString(value, 2048);
  if (!raw) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ConfigError(`${name} must be a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ConfigError(`${name} must use http or https`);
  }
  return parsed.toString().replace(/\/+$/, "");
}

function cleanBool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function cleanNumber(value: unknown, min: number, max: number): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function cleanStringArray(value: unknown, maxItems = 20, maxLen = 64): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value
    .map((v) => cleanString(v, maxLen))
    .filter((v): v is string => Boolean(v))
    .slice(0, maxItems);
  return out.length ? out : undefined;
}

function cleanQualities(value: unknown): string[] | undefined {
  const list = cleanStringArray(value, 8, 12);
  if (!list) return undefined;
  return list
    .map((q) => q.toLowerCase().replace(/p$/, "").replace(/[^a-z0-9]/g, ""))
    .map((q) => (q === "4k" ? "2160p" : /^\d+$/.test(q) ? `${q}p` : `${q}p`))
    .filter((q, i, all) => all.indexOf(q) === i);
}

function normalizeDebrid(raw: unknown): DebridKeys {
  if (!isRecord(raw)) return {};
  const out: DebridKeys = {};
  for (const id of DEBRID_IDS) {
    const key = cleanKey(raw[id]);
    if (key) out[id] = key;
  }
  return out;
}

function normalizeOrder(raw: unknown, configured: DebridId[]): DebridId[] {
  const requested = Array.isArray(raw)
    ? raw.filter((id): id is DebridId => typeof id === "string" && (DEBRID_IDS as readonly string[]).includes(id))
    : [];
  const order = [...new Set([...requested, ...DEFAULT_DEBRID_ORDER])];
  const configuredSet = new Set(configured);
  return order.filter((id) => configuredSet.has(id));
}

function normalizeTorrent(raw: unknown): TorrentSourcesConfig {
  if (!isRecord(raw)) return {};
  const out: TorrentSourcesConfig = {};
  for (const id of Object.keys(DEFAULT_TORRENT_SOURCES) as Array<keyof TorrentSourcesConfig>) {
    const value = cleanBool(raw[id]);
    if (value !== undefined && value !== DEFAULT_TORRENT_SOURCES[id]) out[id] = value;
  }
  return out;
}

function normalizeNewznab(raw: unknown): NewznabIndexerConfig[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: NewznabIndexerConfig[] = [];
  for (const entry of raw.slice(0, 25)) {
    if (!isRecord(entry)) continue;
    const name = cleanString(entry.name, 64);
    const url = cleanUrl(entry.url, "Indexer URL");
    const key = cleanKey(entry.key);
    if (!url || !key) continue;
    const categories = Array.isArray(entry.categories)
      ? entry.categories
          .map((c) => cleanNumber(c, 1, 999_999))
          .filter((c): c is number => c !== undefined)
          .slice(0, 20)
      : undefined;
    out.push({
      name: name || new URL(url).hostname,
      url,
      key,
      ...(categories?.length ? { categories } : {}),
    });
  }
  return out.length ? out : undefined;
}

function normalizeProwlarr(raw: unknown): ProwlarrConfig | undefined {
  if (!isRecord(raw)) return undefined;
  const url = cleanUrl(raw.url, "Prowlarr URL");
  const key = cleanKey(raw.key);
  if (!url || !key) return undefined;
  const indexerIds = Array.isArray(raw.indexerIds)
    ? raw.indexerIds
        .map((v) => cleanNumber(v, 1, 999_999))
        .filter((v): v is number => v !== undefined)
        .slice(0, 50)
    : undefined;
  return { url, key, ...(indexerIds?.length ? { indexerIds } : {}) };
}

function normalizeWeb(raw: unknown): WebAdultConfig | undefined {
  if (!isRecord(raw)) return undefined;
  const enabled = cleanBool(raw.enabled);
  const sites = cleanStringArray(raw.sites, 10, 32)
    ?.map((s) => s.toLowerCase())
    .filter((s) => ADULT_SITES.includes(s));
  const maxPerSite = cleanNumber(raw.maxPerSite, 1, 30);
  if (enabled === undefined && !sites && maxPerSite === undefined) return undefined;
  return {
    ...(enabled !== undefined ? { enabled } : {}),
    ...(sites?.length ? { sites } : {}),
    ...(maxPerSite !== undefined ? { maxPerSite } : {}),
  };
}

function normalizeAdult(raw: unknown): AdultConfig | undefined {
  if (!isRecord(raw)) return undefined;
  const tpdb = cleanKey(raw.tpdb);
  const showInMain = cleanBool(raw.showInMain);
  let stashdb: AdultConfig["stashdb"];
  if (isRecord(raw.stashdb)) {
    const url = cleanUrl(raw.stashdb.url, "StashDB URL");
    const key = cleanKey(raw.stashdb.key);
    if (url || key) stashdb = { ...(url ? { url } : {}), ...(key ? { key } : {}) };
  }
  const web = normalizeWeb(raw.web);
  if (!tpdb && !stashdb && !web && showInMain === undefined) return undefined;
  return {
    ...(tpdb ? { tpdb } : {}),
    ...(stashdb ? { stashdb } : {}),
    ...(web ? { web } : {}),
    ...(showInMain !== undefined ? { showInMain } : {}),
  };
}

function normalizeFilters(raw: unknown): FiltersConfig {
  if (!isRecord(raw)) return {};
  const out: FiltersConfig = {};
  const maxResults = cleanNumber(raw.maxResults, 1, 200);
  const maxPerSource = cleanNumber(raw.maxPerSource, 1, 200);
  const minSeeders = cleanNumber(raw.minSeeders, 0, 100_000);
  const minSizeMB = cleanNumber(raw.minSizeMB, 0, 100_000);
  const maxSizeGB = cleanNumber(raw.maxSizeGB, 1, 2000);
  const qualities = cleanQualities(raw.qualities);
  const excludeCam = cleanBool(raw.excludeCam);
  const requireCached = cleanBool(raw.requireCached);
  const cacheCheckTimeoutMs = cleanNumber(raw.cacheCheckTimeoutMs, 250, 15_000);
  if (maxResults !== undefined) out.maxResults = maxResults;
  if (maxPerSource !== undefined) out.maxPerSource = maxPerSource;
  if (minSeeders !== undefined) out.minSeeders = minSeeders;
  if (minSizeMB !== undefined) out.minSizeMB = minSizeMB;
  if (maxSizeGB !== undefined) out.maxSizeGB = maxSizeGB;
  if (qualities) out.qualities = qualities;
  if (excludeCam !== undefined) out.excludeCam = excludeCam;
  if (requireCached !== undefined) out.requireCached = requireCached;
  if (cacheCheckTimeoutMs !== undefined) out.cacheCheckTimeoutMs = cacheCheckTimeoutMs;
  return out;
}

function normalizePlayback(raw: unknown): PlaybackConfig {
  if (!isRecord(raw)) return {};
  const downloads = cleanBool(raw.downloads);
  const proxy = raw.proxy === "auto" || raw.proxy === "always" || raw.proxy === "never" ? raw.proxy : undefined;
  const resolveTimeoutMs = cleanNumber(raw.resolveTimeoutMs, 5_000, 300_000);
  return {
    ...(downloads !== undefined ? { downloads } : {}),
    ...(proxy ? { proxy } : {}),
    ...(resolveTimeoutMs !== undefined ? { resolveTimeoutMs } : {}),
  };
}

export function normalizeConfig(raw: unknown): Config {
  if (raw !== undefined && raw !== null && !isRecord(raw)) {
    throw new ConfigError("Configuration must be a JSON object");
  }
  const input = isRecord(raw) ? raw : {};
  const debrid = normalizeDebrid(input.debrid);
  const configured = DEBRID_IDS.filter((id) => Boolean(debrid[id]));
  const config: Config = {
    v: CONFIG_VERSION,
    debrid,
    debridOrder: normalizeOrder(input.debridOrder, configured),
    torrent: normalizeTorrent(input.torrent),
    filters: normalizeFilters(input.filters),
    playback: normalizePlayback(input.playback),
  };
  const name = cleanString(input.name, 64);
  if (name) config.name = name;
  const useServerKeys = cleanBool(input.useServerKeys);
  if (useServerKeys !== undefined) config.useServerKeys = useServerKeys;
  const publicUrl = cleanUrl(input.publicUrl, "Public URL");
  if (publicUrl) config.publicUrl = publicUrl;
  const newznab = normalizeNewznab(input.newznab);
  if (newznab) config.newznab = newznab;
  const prowlarr = normalizeProwlarr(input.prowlarr);
  if (prowlarr) config.prowlarr = prowlarr;
  const adult = normalizeAdult(input.adult);
  if (adult) config.adult = adult;
  return config;
}

/** Compact, normalized representation safe to put in a URL. */
export function serializeConfig(config: Config): string {
  return JSON.stringify(compact(config));
}

function compact(value: unknown): unknown {
  if (Array.isArray(value)) {
    const arr = value.map(compact).filter((v) => v !== undefined);
    return arr.length ? arr : undefined;
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const c = compact(v);
      if (c !== undefined) out[k] = c;
    }
    return Object.keys(out).length ? out : undefined;
  }
  if (value === undefined) return undefined;
  return value;
}

export function encodeConfig(config: Config): string {
  const json = serializeConfig(config);
  return Buffer.from(json, "utf8").toString("base64url");
}

export function decodeConfig(encoded: string): Config {
  if (!encoded || encoded === "default") return normalizeConfig({});
  if (encoded.length > 16_384) throw new ConfigError("Configuration is too large");
  let json: string;
  try {
    json = Buffer.from(encoded, "base64url").toString("utf8");
  } catch {
    throw new ConfigError("Invalid configuration encoding");
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new ConfigError("Invalid configuration JSON");
  }
  return normalizeConfig(raw);
}

/** Config values that differ from stock defaults, used by the UI summary. */
export function diffFromDefaults(config: Config): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (Object.keys(config.debrid).length) out.debrid = Object.keys(config.debrid);
  if (config.newznab?.length) out.newznab = config.newznab.map((n) => n.name);
  if (config.prowlarr) out.prowlarr = true;
  if (config.adult?.tpdb) out.tpdb = true;
  if (config.adult?.stashdb) out.stashdb = true;
  if (config.adult?.web) out.webAdult = true;
  return out;
}

export interface ServerEnv {
  RD_KEY?: string;
  TB_KEY?: string;
  AD_KEY?: string;
  OC_KEY?: string;
  DL_KEY?: string;
  TPDB_KEY?: string;
  STASHDB_KEY?: string;
  STASHDB_URL?: string;
  PROWLARR_URL?: string;
  PROWLARR_KEY?: string;
  NZB_INDEXERS?: string;
  PUBLIC_URL?: string;
}

/** Keys and indexers the operator configured once, server-side. */
export function configFromEnv(env: ServerEnv = process.env as ServerEnv): Config {
  const debrid: DebridKeys = {};
  if (cleanKey(env.RD_KEY)) debrid.realdebrid = cleanKey(env.RD_KEY);
  if (cleanKey(env.TB_KEY)) debrid.torbox = cleanKey(env.TB_KEY);
  if (cleanKey(env.AD_KEY)) debrid.alldebrid = cleanKey(env.AD_KEY);
  if (cleanKey(env.OC_KEY)) debrid.offcloud = cleanKey(env.OC_KEY);
  if (cleanKey(env.DL_KEY)) debrid.debridlink = cleanKey(env.DL_KEY);

  const raw: Record<string, unknown> = {
    useServerKeys: true,
    debrid,
  };
  if (env.PUBLIC_URL) raw.publicUrl = env.PUBLIC_URL;
  if (env.PROWLARR_URL && env.PROWLARR_KEY) {
    raw.prowlarr = { url: env.PROWLARR_URL, key: env.PROWLARR_KEY };
  }
  if (env.NZB_INDEXERS) {
    try {
      const parsed = JSON.parse(env.NZB_INDEXERS);
      if (Array.isArray(parsed)) raw.newznab = parsed;
    } catch {
      // Ignore malformed optional env JSON; surfacing it happens at startup.
    }
  }
  const adult: Record<string, unknown> = {};
  if (env.TPDB_KEY) adult.tpdb = env.TPDB_KEY;
  if (env.STASHDB_KEY || env.STASHDB_URL) {
    adult.stashdb = {
      ...(env.STASHDB_URL ? { url: env.STASHDB_URL } : {}),
      ...(env.STASHDB_KEY ? { key: env.STASHDB_KEY } : {}),
    };
  }
  if (Object.keys(adult).length) raw.adult = adult;
  try {
    return normalizeConfig(raw);
  } catch {
    return normalizeConfig({ useServerKeys: true, debrid });
  }
}

/**
 * Merge a user's config with the server env. Server keys fill gaps unless the
 * user explicitly disabled that. This is what makes a bare /manifest.json
 * usable on an operator-configured deployment.
 */
export function effectiveConfig(config: Config, envConfig: Config): Config {
  if (config.useServerKeys === false) return config;
  const merged: Config = {
    ...config,
    debrid: {
      ...envConfig.debrid,
      ...config.debrid,
    },
  };
  const configured = DEBRID_IDS.filter((id) => Boolean(merged.debrid[id]));
  merged.debridOrder = normalizeOrder(
    [...(config.debridOrder ?? []), ...(envConfig.debridOrder ?? [])],
    configured,
  );
  if (!merged.newznab?.length && envConfig.newznab?.length) merged.newznab = envConfig.newznab;
  if (!merged.prowlarr && envConfig.prowlarr) merged.prowlarr = envConfig.prowlarr;
  if (!merged.publicUrl && envConfig.publicUrl) merged.publicUrl = envConfig.publicUrl;
  if (envConfig.adult) {
    merged.adult = {
      ...envConfig.adult,
      ...(config.adult ?? {}),
      stashdb: config.adult?.stashdb ?? envConfig.adult.stashdb,
      web: config.adult?.web ?? envConfig.adult.web,
    };
  }
  return merged;
}

export function resolveFilters(config: Config): Required<FiltersConfig> {
  return { ...DEFAULT_FILTERS, ...(config.filters ?? {}) };
}

export function resolvePlayback(config: Config): Required<PlaybackConfig> {
  return { ...DEFAULT_PLAYBACK, ...(config.playback ?? {}) };
}

export function resolveTorrentSources(config: Config): Required<TorrentSourcesConfig> {
  return { ...DEFAULT_TORRENT_SOURCES, ...(config.torrent ?? {}) };
}

export function configuredDebrids(config: Config): DebridId[] {
  const order = normalizeOrder(config.debridOrder, DEBRID_IDS.filter((id) => Boolean(config.debrid[id])));
  return order.length ? order : DEBRID_IDS.filter((id) => Boolean(config.debrid[id]));
}

export function adultSites(config: Config): string[] {
  const sites = config.adult?.web?.sites;
  return sites?.length ? sites : ADULT_SITES;
}
