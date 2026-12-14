import type { DebridId, Logger } from "../../core/types.js";
import type { HttpClient } from "../../core/http.js";
import type { HosterId } from "./index.js";

/**
 * Which debrid service can unrestrict which file host.
 *
 * Host support changes silently (Real-Debrid, TorBox and AllDebrid have all
 * dropped FileJoker at various times), and a stale map tells visitors their
 * account can open a link it cannot — the exact "found it but nothing plays"
 * failure. The fallback below was verified on 2026-12-14 against the
 * providers' published host lists; while the server runs, the public lists
 * (Real-Debrid, TorBox, AllDebrid) are re-fetched every few hours so the
 * pairing stays truthful.
 */
export const DEBRID_HOSTS_FALLBACK: Record<DebridId, readonly HosterId[]> = {
  realdebrid: [
    "keep2share",
    "tezfiles",
    "rapidgator",
    "nitroflare",
    "ddownload",
    "1fichier",
    "katfile",
    "turbobit",
    "mediafire",
  ],
  torbox: ["1fichier", "turbobit", "mediafire"],
  alldebrid: ["1fichier", "katfile", "mediafire", "rapidgator", "turbobit"],
  debridlink: ["tezfiles", "ddownload", "1fichier", "katfile", "turbobit", "mediafire"],
  offcloud: ["rapidgator", "nitroflare", "1fichier"],
  premiumize: ["rapidgator", "1fichier", "mediafire"],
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

/**
 * Refresh the public host lists (Real-Debrid, TorBox, AllDebrid). A failed or
 * empty answer keeps the previous list, so a bad response cannot empty the map.
 */
export async function refreshDebridHosts(http: HttpClient, logger: Logger): Promise<void> {
  const ids: DebridId[] = ["realdebrid", "torbox", "alldebrid"];
  const fetchers = [realDebridHosts, torboxHosts, alldebridHosts];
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
