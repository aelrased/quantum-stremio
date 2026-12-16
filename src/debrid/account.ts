import type { HttpClient } from "../core/http.js";
import type { DebridId } from "../core/types.js";

/**
 * "Check my keys": ask each debrid service whether a key works and whether the account is premium.
 * One cheap, read-only account request per provider; keys are never logged or stored, and nothing
 * but the outcome (valid, premium, expiry) goes back to the browser — no user names or emails.
 */

export interface KeyCheck {
  ok: boolean;
  /** undefined when the service doesn't say. */
  premium?: boolean;
  /** ISO date the premium period ends, when the service reports it. */
  expires?: string;
  /** Short reason when `ok` is false. */
  error?: string;
}

const AD_AGENT = "quantum-stremio";
/** Most non-debrid checks run per press of "Check my keys". */
const MAX_OTHER_CHECKS = 8;
/** The single failure answer for user-supplied indexer addresses. */
const UNREACHABLE = "Not reachable, or not a Newznab/Torznab/Prowlarr address";
const TIMEOUT = 10_000;

function isoFromUnix(seconds: unknown): string | undefined {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : undefined;
}

function isoFromString(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  const t = Date.parse(value);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

async function getJson(
  http: HttpClient,
  url: string,
  headers: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await http.raw(url, { headers, timeoutMs: TIMEOUT, throwOnError: false, retries: 0, signal });
  let body: Record<string, unknown> = {};
  try {
    const parsed = await response.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    // Not JSON: the status code decides.
  }
  return { status: response.status, body };
}

const rejected = (status: number): KeyCheck => ({
  ok: false,
  error: status === 401 || status === 403 ? "Key rejected" : `Service answered ${status}`,
});

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

async function checkOne(id: DebridId, key: string, http: HttpClient, signal?: AbortSignal): Promise<KeyCheck> {
  const bearer = { authorization: `Bearer ${key}`, accept: "application/json" };
  switch (id) {
    case "realdebrid": {
      const { status, body } = await getJson(http, "https://api.real-debrid.com/rest/1.0/user", bearer, signal);
      if (status !== 200) return rejected(status);
      const premium = body.type === "premium";
      const expires = premium ? isoFromString(body.expiration) : undefined;
      return { ok: true, premium, ...(expires ? { expires } : {}) };
    }
    case "torbox": {
      const { status, body } = await getJson(http, "https://api.torbox.app/v1/api/user/me", bearer, signal);
      const data = obj(body.data);
      if (status !== 200 || body.success === false) return rejected(status === 200 ? 401 : status);
      const plan = Number(data.plan);
      const expires = isoFromString(data.premium_expires_at);
      return { ok: true, ...(Number.isFinite(plan) ? { premium: plan > 0 } : {}), ...(expires ? { expires } : {}) };
    }
    case "alldebrid": {
      const url = new URL("https://api.alldebrid.com/v4/user");
      url.searchParams.set("agent", AD_AGENT);
      const { status, body } = await getJson(http, url.toString(), bearer, signal);
      if (status !== 200 || body.status !== "success") return rejected(status === 200 ? 401 : status);
      const user = obj(obj(body.data).user);
      const expires = user.isPremium ? isoFromUnix(user.premiumUntil) : undefined;
      return { ok: true, premium: Boolean(user.isPremium), ...(expires ? { expires } : {}) };
    }
    case "debridlink": {
      const { status, body } = await getJson(http, "https://debrid-link.com/api/v2/account/infos", bearer, signal);
      if (status !== 200 || body.success !== true) return rejected(status === 200 ? 401 : status);
      const value = obj(body.value);
      const left = Number(value.premiumLeft);
      const premium = Number.isFinite(left) ? left > 0 : undefined;
      const expires = premium && left > 0 ? new Date(Date.now() + left * 1000).toISOString() : undefined;
      return { ok: true, ...(premium !== undefined ? { premium } : {}), ...(expires ? { expires } : {}) };
    }
    case "premiumize": {
      const url = new URL("https://www.premiumize.me/api/account/info");
      url.searchParams.set("apikey", key);
      const { status, body } = await getJson(http, url.toString(), { accept: "application/json" }, signal);
      if (status !== 200 || body.status !== "success") return rejected(status === 200 ? 401 : status);
      const expires = isoFromUnix(body.premium_until);
      const premium = expires ? Date.parse(expires) > Date.now() : false;
      return { ok: true, premium, ...(premium && expires ? { expires } : {}) };
    }
    case "offcloud": {
      // Documented read-only cache check with POST variables; a bad key answers 401/403.
      const url = new URL("https://offcloud.com/api/cache");
      url.searchParams.set("key", key);
      const response = await http.raw(url.toString(), {
        method: "POST",
        headers: {
          ...bearer,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: "hashes%5B%5D=0000000000000000000000000000000000000000",
        timeoutMs: TIMEOUT,
        throwOnError: false,
        retries: 0,
        signal,
      });
      let invalid = false;
      try {
        const parsed = await response.json();
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && "error" in parsed) invalid = true;
      } catch {
        // Non-JSON: the status code decides.
      }
      await response.body?.cancel().catch(() => undefined);
      return response.status === 200 && !invalid
        ? { ok: true }
        : rejected(response.status === 200 ? 401 : response.status);
    }
    default:
      return { ok: false, error: "Unknown provider" };
  }
}

export async function checkDebridKeys(
  keys: Partial<Record<DebridId, string>>,
  http: HttpClient,
  signal?: AbortSignal,
): Promise<Partial<Record<DebridId, KeyCheck>>> {
  const entries = Object.entries(keys).filter((entry): entry is [DebridId, string] => Boolean(entry[1]));
  const results = await Promise.all(
    entries.map(async ([id, key]) => {
      try {
        return [id, await checkOne(id, key, http, signal)] as const;
      } catch {
        return [id, { ok: false, error: "Service unreachable" }] as const;
      }
    }),
  );
  return Object.fromEntries(results);
}

/** One non-debrid account or indexer check, labelled for display. */
export interface OtherCheck extends KeyCheck {
  label: string;
}

interface AccountSettings {
  easynews?: { username: string; password: string };
  listKeys?: { trakt?: string; mdblist?: string };
  newznab?: Array<{ name: string; url: string; key?: string }>;
  torznab?: Array<{ name: string; url: string; key?: string }>;
  prowlarr?: { url: string; key: string };
  files?: {
    hosters?: {
      filejoker?: { user?: string; password?: string; apiKey?: string; cookie?: string };
      keep2share?: { user?: string; password?: string };
      tezfiles?: { user?: string; password?: string };
      gofile?: { token?: string };
    };
  };
}

async function k2sLogin(
  http: HttpClient,
  api: string,
  user: string,
  password: string,
  signal?: AbortSignal,
): Promise<KeyCheck> {
  const response = await http.raw(api, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ method: "login", params: { username: user, password } }),
    timeoutMs: TIMEOUT,
    throwOnError: false,
    retries: 0,
    signal,
  });
  const body = obj(await response.json().catch(() => ({})));
  if (response.status === 200 && typeof body.auth_token === "string") return { ok: true };
  return {
    ok: false,
    error: /captcha/i.test(JSON.stringify(body)) ? "Login needs a captcha on the site first" : "Login rejected",
  };
}

/** Newznab/Torznab: `t=caps` with the key; a bad key comes back as an `<error>` document. */
async function indexerCaps(
  http: HttpClient,
  url: string,
  key: string | undefined,
  signal?: AbortSignal,
): Promise<KeyCheck> {
  const target = new URL(url);
  target.searchParams.set("t", "caps");
  if (key) target.searchParams.set("apikey", key);
  const response = await http.raw(target.toString(), {
    timeoutMs: TIMEOUT,
    throwOnError: false,
    retries: 0,
    signal,
    publicOnly: true,
  });
  const text = (await response.text().catch(() => "")).slice(0, 4000);
  if (response.status === 401 || response.status === 403 || /<error[^>]+code="1\d\d"/i.test(text)) {
    return { ok: false, error: "Key rejected" };
  }
  // One answer for every other failure, so the check can't be used to tell services apart.
  return response.status === 200 && /<caps[\s>]/i.test(text) ? { ok: true } : { ok: false, error: UNREACHABLE };
}

/**
 * Everything else a configuration can log in to: file-host accounts, Easynews, indexers and list
 * services. Same rules as the debrid check: read-only calls, nothing stored or logged, and only
 * valid/premium comes back. Indexer addresses are user-supplied, so they honour PRIVATE_URLS.
 */
export async function checkOtherAccounts(
  config: AccountSettings,
  http: HttpClient,
  signal?: AbortSignal,
): Promise<OtherCheck[]> {
  const jobs: Array<{ label: string; run: () => Promise<KeyCheck> }> = [];
  const hosters = config.files?.hosters ?? {};
  if (hosters.filejoker?.cookie) {
    const cookie = hosters.filejoker.cookie;
    jobs.push({
      label: "FileJoker",
      run: async () => {
        const response = await http.raw("https://filejoker.net/", {
          headers: { cookie, accept: "text/html,application/xhtml+xml" },
          timeoutMs: TIMEOUT,
          throwOnError: false,
          retries: 0,
          signal,
        });
        const body = await response.text().catch(() => "");
        return response.status === 200 && /\/logout|log ?out|sign ?out/i.test(body)
          ? { ok: true }
          : { ok: false, error: "Cookie rejected or expired — copy a fresh filejoker.net cookie" };
      },
    });
  } else if (hosters.filejoker?.user && hosters.filejoker.password) {
    const { user, password } = hosters.filejoker;
    jobs.push({
      label: "FileJoker",
      run: async () => {
        // XFileSharing login: a good session answers with a redirect and an `xfss` cookie, while a
        // rejected one comes back as the login page itself.
        const response = await http.raw("https://filejoker.net/login", {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            accept: "text/html,application/xhtml+xml",
            referer: "https://filejoker.net/login",
          },
          body: new URLSearchParams({
            op: "login",
            email: user,
            login: user,
            password,
            redirect: "https://filejoker.net/",
          }).toString(),
          timeoutMs: TIMEOUT,
          redirect: "manual",
          throwOnError: false,
          retries: 0,
          signal,
        });
        await response.body?.cancel().catch(() => undefined);
        const cookies = response.headers.get("set-cookie") ?? "";
        const location = response.headers.get("location") ?? "";
        const redirected = response.status >= 300 && response.status < 400 && !/login/i.test(location);
        if (/xfss=/i.test(cookies) || redirected) return { ok: true };
        if (/captcha/i.test(location)) {
          return { ok: false, error: "Login blocked by a captcha — paste a browser session cookie instead" };
        }
        return rejected(response.status >= 400 ? response.status : 401);
      },
    });
  }
  if (hosters.keep2share?.user && hosters.keep2share.password) {
    const { user, password } = hosters.keep2share;
    jobs.push({ label: "K2S", run: () => k2sLogin(http, "https://keep2share.cc/api/v2", user, password, signal) });
  }
  if (hosters.tezfiles?.user && hosters.tezfiles.password) {
    const { user, password } = hosters.tezfiles;
    jobs.push({ label: "TezFiles", run: () => k2sLogin(http, "https://tezfiles.com/api/v2", user, password, signal) });
  }
  const gofileToken = hosters.gofile?.token;
  if (gofileToken) {
    jobs.push({
      label: "GoFile",
      run: async () => {
        const auth = { authorization: `Bearer ${gofileToken}`, accept: "application/json" };
        const id = await getJson(http, "https://api.gofile.io/accounts/getid", auth, signal);
        const accountId = obj(id.body.data).id;
        if (id.status !== 200 || id.body.status !== "ok" || typeof accountId !== "string") return rejected(401);
        const account = await getJson(
          http,
          `https://api.gofile.io/accounts/${encodeURIComponent(accountId)}`,
          auth,
          signal,
        );
        const tier = obj(account.body.data).tier;
        return { ok: true, ...(typeof tier === "string" ? { premium: tier === "premium" } : {}) };
      },
    });
  }
  const easynews = config.easynews;
  if (easynews?.username && easynews.password) {
    jobs.push({
      label: "Easynews",
      run: async () => {
        const basic = `Basic ${Buffer.from(`${easynews.username}:${easynews.password}`).toString("base64")}`;
        const { status } = await getJson(
          http,
          "https://members.easynews.com/2.0/search/solr-search/?gps=test&pby=1",
          { authorization: basic, accept: "application/json" },
          signal,
        );
        return status === 200 ? { ok: true } : rejected(status);
      },
    });
  }
  const seenIndexers = new Set<string>();
  const firstTime = (url: string) => !seenIndexers.has(url) && Boolean(seenIndexers.add(url));
  for (const indexer of (config.newznab ?? []).filter((i) => firstTime(`${i.url} ${i.key ?? ""}`))) {
    jobs.push({ label: `${indexer.name} (Newznab)`, run: () => indexerCaps(http, indexer.url, indexer.key, signal) });
  }
  for (const indexer of (config.torznab ?? []).filter((i) => firstTime(`${i.url} ${i.key ?? ""}`))) {
    jobs.push({ label: `${indexer.name} (Torznab)`, run: () => indexerCaps(http, indexer.url, indexer.key, signal) });
  }
  const prowlarr = config.prowlarr;
  if (prowlarr?.url && prowlarr.key) {
    jobs.push({
      label: "Prowlarr",
      run: async () => {
        const response = await http.raw(`${prowlarr.url.replace(/\/+$/, "")}/api/v1/system/status`, {
          headers: { "x-api-key": prowlarr.key, accept: "application/json" },
          timeoutMs: TIMEOUT,
          throwOnError: false,
          retries: 0,
          signal,
          publicOnly: true,
        });
        await response.body?.cancel().catch(() => undefined);
        if (response.status === 200) return { ok: true };
        return response.status === 401 || response.status === 403
          ? rejected(response.status)
          : { ok: false, error: UNREACHABLE };
      },
    });
  }
  const trakt = config.listKeys?.trakt;
  if (trakt) {
    jobs.push({
      label: "Trakt",
      run: async () => {
        const { status } = await getJson(
          http,
          "https://api.trakt.tv/movies/trending?limit=1",
          { "trakt-api-version": "2", "trakt-api-key": trakt, accept: "application/json" },
          signal,
        );
        return status === 200 ? { ok: true } : rejected(status);
      },
    });
  }
  const mdblist = config.listKeys?.mdblist;
  if (mdblist) {
    jobs.push({
      label: "MDBList",
      run: async () => {
        const url = new URL("https://api.mdblist.com/user");
        url.searchParams.set("apikey", mdblist);
        const { status } = await getJson(http, url.toString(), { accept: "application/json" }, signal);
        return status === 200 ? { ok: true } : rejected(status);
      },
    });
  }
  // At most 8 checks per press, 3 at a time: enough for a real setup, useless as an amplifier.
  const run = async ({ label, run: check }: (typeof jobs)[number]): Promise<OtherCheck> => {
    try {
      return { label: label.slice(0, 80), ...(await check()) };
    } catch (error) {
      const blocked = error instanceof Error && error.name === "PrivateDestinationError";
      return {
        label: label.slice(0, 80),
        ok: false,
        error: blocked ? "Private address not allowed here" : UNREACHABLE,
      };
    }
  };
  const selected = jobs.slice(0, MAX_OTHER_CHECKS);
  const results: OtherCheck[] = new Array(selected.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, selected.length) }, async () => {
      while (next < selected.length) {
        const i = next++;
        results[i] = await run(selected[i] as (typeof jobs)[number]);
      }
    }),
  );
  return results;
}
