import type { DebridId, Logger } from "../../core/types.js";
import type { HttpClient } from "../../core/http.js";
import type { HosterId } from "./index.js";

/**
 * Which debrid service can unrestrict which file host.
 *
 * Host support changes silently (Real-Debrid, TorBox and AllDebrid have all
 * dropped FileJoker at various times), and a stale map tells visitors their
 * account can open a link it cannot — the exact "found it but nothing plays"
 * failure. Real-Debrid, TorBox and AllDebrid expose public host lists that are
 * re-fetched every few hours while the server runs; the fallback below is the
 * 2026-12-15 snapshot of those lists. Offcloud, Debrid-Link and Premiumize
 * have no public host-list endpoint, so their entries come from each service's
 * documented host list (intersected with the hosts we recognize).
 */
export const DEBRID_HOSTS_FALLBACK: Record<DebridId, readonly HosterId[]> = {
  realdebrid: [
    "1fichier",
    "2shared",
    "4shared",
    "alfafile",
    "anzfile",
    "backin",
    "bayfiles",
    "bdupload",
    "brupload",
    "btafile",
    "catshare",
    "clicknupload",
    "cosmobox",
    "dailyuploads",
    "daofile",
    "ddownload",
    "depositfiles",
    "dlfree",
    "douploads",
    "dropapk",
    "dropbox",
    "earn4files",
    "easybytez",
    "exload",
    "extmatrix",
    "fastclick",
    "fastdown",
    "faststore",
    "fikper",
    "file4safe",
    "fileal",
    "fileboom",
    "filefactory",
    "filefox",
    "filenext",
    "filer",
    "filerio",
    "filesabc",
    "filespace",
    "filestore",
    "fileup",
    "fileupload",
    "filextras",
    "filezip",
    "fireget",
    "flashbit",
    "florenfile",
    "fshare",
    "gdrive",
    "gigapeta",
    "goloady",
    "heroupload",
    "hexload",
    "hitfile",
    "hotlink",
    "hulkshare",
    "icerbox",
    "icloud",
    "inclouddrive",
    "isracloud",
    "katfile",
    "keep2share",
    "letsupload",
    "loadto",
    "mdiaload",
    "mediafire",
    "mega",
    "mixdrop",
    "mixloads",
    "mp4upload",
    "nelion",
    "nitroflare",
    "oboom",
    "prefiles",
    "rapidgator",
    "rapidrar",
    "rapidu",
    "rarefile",
    "redbunker",
    "rockfile",
    "sendcm",
    "sendit",
    "sendspace",
    "simfileshare",
    "solidfiles",
    "speeddown",
    "streamtape",
    "takefile",
    "terabytez",
    "tezfiles",
    "turbobit",
    "tusfiles",
    "ubiqfile",
    "ulozto",
    "unibytes",
    "uploadbox",
    "uploadboy",
    "uploadc",
    "uploadev",
    "uploadgig",
    "uploadrar",
    "uploady",
    "uppit",
    "upstore",
    "uptobox",
    "userscloud",
    "usersdrive",
    "voe",
    "wdupload",
    "wipfiles",
    "worldbytez",
    "worldfiles",
    "wupfile",
    "wushare",
    "xubster",
    "zippyshare",
  ],
  torbox: [
    "1fichier",
    "4shared",
    "akirabox",
    "alfafile",
    "bunkr",
    "buzzheavier",
    "catbox",
    "darkibox",
    "datanodes",
    "datavaults",
    "dropapk",
    "dropbox",
    "extmatrix",
    "fastclick",
    "filefactory",
    "fileq",
    "filer",
    "filespace",
    "filestore",
    "filesvc",
    "fuckingfast",
    "gdrive",
    "gofile",
    "hexload",
    "hitfile",
    "hubcloud",
    "hubdrive",
    "isracloud",
    "koofr",
    "krakenfiles",
    "mediafire",
    "mega",
    "megaup",
    "mixdrop",
    "mixloads",
    "pillowcase",
    "pixeldrain",
    "qiwi",
    "sendcm",
    "sendit",
    "sendspace",
    "sharemods",
    "streamtape",
    "swisstransfer",
    "terabytez",
    "transferit",
    "transfernow",
    "turbobit",
    "tusfiles",
    "up4ever",
    "uploadhaven",
    "uploady",
    "userscloud",
    "usersfiles",
    "vikingfile",
    "webshare",
    "worldbytez",
    "wupfile",
    "yandexdisk",
    "zerofs",
  ],
  alldebrid: [
    "1fichier",
    "9xupload",
    "alfafile",
    "dailyuploads",
    "exload",
    "fastbit",
    "fileal",
    "filerio",
    "filespace",
    "filezip",
    "hitfile",
    "hot4share",
    "isracloud",
    "mediafire",
    "mega",
    "mixdrop",
    "rapidgator",
    "streamtape",
    "turbobit",
    "uploadbank",
    "uploadbox",
    "uploader",
    "uploadhaven",
    "usersdrive",
    "worldfiles",
  ],
  debridlink: [
    "1fichier",
    "clicknupload",
    "dailyuploads",
    "dropbox",
    "elitefile",
    "emload",
    "fileal",
    "fileaxa",
    "filecat",
    "filedot",
    "filespace",
    "filestore",
    "filextras",
    "filezz",
    "gdrive",
    "gigapeta",
    "gofile",
    "goloady",
    "hitfile",
    "hulkshare",
    "icloud",
    "isracloud",
    "katfile",
    "kshared",
    "mediafire",
    "mega",
    "mixdrop",
    "pcloud",
    "pixeldrain",
    "prefiles",
    "rapidgator",
    "silkfiles",
    "terabytez",
    "tezfiles",
    "turbobit",
    "uploady",
    "wdupload",
    "workupload",
    "worldfiles",
  ],
  offcloud: [
    "1fichier",
    "2shared",
    "4shared",
    "anzfile",
    "backin",
    "bdupload",
    "catshare",
    "clicknupload",
    "dailyuploads",
    "daofile",
    "ddownload",
    "depositfiles",
    "dlfree",
    "douploads",
    "dropapk",
    "dropbox",
    "easybytez",
    "exload",
    "extmatrix",
    "faststore",
    "fileal",
    "filefactory",
    "filefox",
    "filenext",
    "filer",
    "filerio",
    "filesabc",
    "filespace",
    "fshare",
    "gigapeta",
    "heroupload",
    "hitfile",
    "hotlink",
    "hulkshare",
    "icerbox",
    "inclouddrive",
    "isracloud",
    "katfile",
    "keep2share",
    "mediafire",
    "mega",
    "oboom",
    "prefiles",
    "rapidgator",
    "rapidrar",
    "rapidu",
    "rarefile",
    "redbunker",
    "rockfile",
    "sendit",
    "sendspace",
    "solidfiles",
    "streamtape",
    "tezfiles",
    "turbobit",
    "tusfiles",
    "ubiqfile",
    "ulozto",
    "unibytes",
    "uploadboy",
    "uploadev",
    "uploadgig",
    "uploadrar",
    "uppit",
    "uptobox",
    "usersdrive",
    "webshare",
    "wipfiles",
    "worldbytez",
    "wupfile",
    "wushare",
    "xubster",
  ],
  premiumize: [
    "1fichier",
    "alfafile",
    "clicknupload",
    "dailyuploads",
    "downup",
    "emload",
    "fastfile",
    "fileal",
    "filecat",
    "filefactory",
    "filer",
    "filesmonster",
    "filestoreto",
    "filextras",
    "gdrive",
    "gofile",
    "goloady",
    "hexload",
    "hitfile",
    "hotlink",
    "isracloud",
    "katfile",
    "mdiaload",
    "mediafire",
    "mega",
    "rapidgator",
    "rapidrar",
    "shareplace",
    "streamtape",
    "turbobit",
    "ulozto",
    "uploadgig",
    "uploadrar",
  ],
};

/** Live view, seeded from the fallback and replaced by fetched lists where available. */
const live = new Map<DebridId, Set<HosterId>>(
  (Object.keys(DEBRID_HOSTS_FALLBACK) as DebridId[]).map((id) => [id, new Set(DEBRID_HOSTS_FALLBACK[id])]),
);

/** True when the debrid service currently supports this host. */
export function debridSupportsHost(id: DebridId, hoster: string | undefined): boolean {
  if (!hoster) return false;
  return live.get(id)?.has(hoster as HosterId) ?? false;
}

// Late-bound to avoid an import cycle with ./index.js at module-eval time.
let hosterFor: ((url: string) => HosterId | undefined) | undefined;

/** Wire the domain→hoster lookup (called by ./index.js at import time). */
export function bindHosterLookup(lookup: (url: string) => HosterId | undefined): void {
  hosterFor = lookup;
}

function hosterIdsForDomains(domains: Iterable<string>): Set<HosterId> {
  const out = new Set<HosterId>();
  if (!hosterFor) return out;
  for (const domain of domains) {
    if (!domain || typeof domain !== "string") continue;
    const id = hosterFor(`https://${domain}/`);
    if (id && id !== "generic") out.add(id);
  }
  return out;
}

async function realDebridHosts(http: HttpClient): Promise<Set<HosterId>> {
  // Public, unauthenticated: a map of domain → hoster info.
  const data = await http.json<Record<string, unknown>>("https://api.real-debrid.com/rest/1.0/hosts", {
    timeoutMs: 10_000,
  });
  return hosterIdsForDomains(Object.keys(data ?? {}));
}

async function torboxHosts(http: HttpClient): Promise<Set<HosterId>> {
  const data = await http.json<{ data?: Array<{ domains?: string[]; status?: boolean }> }>(
    "https://api.torbox.app/v1/api/webdl/hosters",
    { timeoutMs: 10_000 },
  );
  const rows = (data?.data ?? []).filter((row) => row.status !== false);
  return hosterIdsForDomains(rows.flatMap((row) => row.domains ?? []));
}

async function alldebridHosts(http: HttpClient): Promise<Set<HosterId>> {
  const data = await http.json<{ data?: { hosts?: Record<string, { domains?: string[]; status?: boolean }> } }>(
    "https://api.alldebrid.com/v4/hosts?agent=quantum",
    { timeoutMs: 10_000 },
  );
  const hosts = Object.values(data?.data?.hosts ?? {}).filter((host) => host?.status !== false);
  return hosterIdsForDomains(hosts.flatMap((host) => host.domains ?? []));
}

async function debridLinkHosts(http: HttpClient): Promise<Set<HosterId>> {
  const data = await http.json<{ value?: Array<{ domains?: string[]; status?: number | boolean }> }>(
    "https://debrid-link.com/api/v2/downloader/hosts",
    { timeoutMs: 10_000 },
  );
  const rows = (Array.isArray(data?.value) ? data.value : []).filter(
    (row) => row?.status === undefined || Boolean(row.status),
  );
  return hosterIdsForDomains(rows.flatMap((row) => row.domains ?? []));
}

async function premiumizeHosts(http: HttpClient): Promise<Set<HosterId>> {
  const data = await http.json<{
    cache?: string[];
    directdl?: string[];
    queue?: string[];
    aliases?: Record<string, string[]>;
  }>("https://www.premiumize.me/api/services/list", { timeoutMs: 10_000 });
  const aliasDomains = Object.values(data?.aliases ?? {}).flatMap((value) => (Array.isArray(value) ? value : []));
  const domains = [
    ...(Array.isArray(data?.cache) ? data.cache : []),
    ...(Array.isArray(data?.directdl) ? data.directdl : []),
    ...(Array.isArray(data?.queue) ? data.queue : []),
    ...aliasDomains,
  ];
  return hosterIdsForDomains(domains);
}

/**
 * Refresh the public host lists (Real-Debrid, TorBox, AllDebrid, Debrid-Link, Premiumize). A
 * failed or empty answer keeps the previous list, so a bad response cannot empty the map.
 * Offcloud has no public host-list endpoint and stays on its documented fallback.
 */
export async function refreshDebridHosts(http: HttpClient, logger: Logger): Promise<void> {
  const ids: DebridId[] = ["realdebrid", "torbox", "alldebrid", "debridlink", "premiumize"];
  const fetchers = [realDebridHosts, torboxHosts, alldebridHosts, debridLinkHosts, premiumizeHosts];
  const results = await Promise.allSettled(fetchers.map((fetch) => fetch(http)));
  results.forEach((result, index) => {
    const id = ids[index];
    if (!id) return;
    if (result.status === "rejected") {
      logger.debug({ provider: id, err: String(result.reason) }, "host list refresh failed; keeping previous list");
      return;
    }
    if (result.value.size) live.set(id, result.value);
  });
  logger.debug(
    {
      realdebrid: live.get("realdebrid")?.size ?? 0,
      torbox: live.get("torbox")?.size ?? 0,
      alldebrid: live.get("alldebrid")?.size ?? 0,
      debridlink: live.get("debridlink")?.size ?? 0,
      premiumize: live.get("premiumize")?.size ?? 0,
    },
    "debrid host lists refreshed",
  );
}

/** Test hook: restore the fallback lists. */
export function resetDebridHosts(): void {
  for (const id of Object.keys(DEBRID_HOSTS_FALLBACK) as DebridId[]) live.set(id, new Set(DEBRID_HOSTS_FALLBACK[id]));
}

const REFRESH_MS = 6 * 60 * 60_000;
let timer: ReturnType<typeof setInterval> | undefined;

/** Refresh now and then every six hours; safe to call more than once. */
export function startDebridHostRefresh(http: HttpClient, logger: Logger): void {
  void refreshDebridHosts(http, logger).catch((error) =>
    logger.debug({ err: String(error) }, "initial debrid host refresh failed"),
  );
  if (timer) return;
  timer = setInterval(() => {
    void refreshDebridHosts(http, logger).catch((error) =>
      logger.debug({ err: String(error) }, "debrid host refresh failed"),
    );
  }, REFRESH_MS);
  timer.unref?.();
}
