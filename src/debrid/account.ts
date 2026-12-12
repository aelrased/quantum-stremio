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
      // The adapter's own read-only call: it fails with 401/403 for a bad key.
      const url = new URL("https://offcloud.com/api/cloud/history");
      url.searchParams.set("key", key);
      const { status } = await getJson(http, url.toString(), bearer, signal);
      return status === 200 ? { ok: true } : rejected(status);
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
