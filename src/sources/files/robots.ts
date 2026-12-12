import type { HttpClient } from "../../core/http.js";
import { hosterIdForUrl } from "../hosters/index.js";

/**
 * robots.txt enforcement for the file indexer (RFC 9309).
 *
 * Every page the indexer fetches (feeds, listing pages, threads, search-result pages) is checked
 * first. Groups are matched by product token ("quantumstremio") with "*" as the fallback, the
 * longest matching rule wins, Allow wins ties, and `*` / `$` wildcards are supported. A missing
 * robots.txt (4xx) allows everything; an unreachable one (network error or 5xx) disallows the
 * fetch for now, as RFC 9309 asks. File hosts are never fetched by the indexer at all.
 */

const PRODUCT_TOKEN = "quantumstremio";
const TTL_MS = 6 * 60 * 60_000;
const MAX_BYTES = 500_000;

interface Rule {
  allow: boolean;
  path: string;
  pattern: RegExp;
}

interface RobotsPolicy {
  rules: Rule[];
  /** Unreachable robots.txt: treat as "disallow everything" until the cache expires. */
  unreachable?: boolean;
}

const cache = new Map<string, { at: number; policy: RobotsPolicy }>();

function toPattern(path: string): RegExp {
  const anchored = path.endsWith("$");
  const body = (anchored ? path.slice(0, -1) : path)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`);
}

/** Parse robots.txt and return the rules that apply to Quantum's indexer. */
export function parseRobots(text: string, token = PRODUCT_TOKEN): Rule[] {
  const groups: Array<{ agents: string[]; rules: Rule[] }> = [];
  let current: { agents: string[]; rules: Rule[] } | undefined;
  let lastWasAgent = false;
  for (const raw of text.slice(0, MAX_BYTES).split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const match = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!match) continue;
    const key = (match[1] ?? "").toLowerCase();
    const value = (match[2] ?? "").trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current || (key !== "allow" && key !== "disallow")) continue;
    // An empty Disallow means "allow everything" and adds no rule.
    if (!value) continue;
    current.rules.push({ allow: key === "allow", path: value, pattern: toPattern(value) });
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== "*" && token.includes(a)));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes("*"));
  return chosen.flatMap((g) => g.rules);
}

/** Whether `rules` allow fetching the path+query of `url`. */
export function rulesAllow(rules: Rule[], url: URL): boolean {
  const target = `${url.pathname}${url.search}`;
  let best: Rule | undefined;
  for (const rule of rules) {
    if (!rule.pattern.test(target)) continue;
    if (
      !best ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}

async function policyFor(origin: string, http: HttpClient, signal?: AbortSignal): Promise<RobotsPolicy> {
  const hit = cache.get(origin);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.policy;
  let policy: RobotsPolicy;
  try {
    const res = await http.text(`${origin}/robots.txt`, {
      timeoutMs: 8_000,
      retries: 0,
      ...(signal ? { signal } : {}),
      headers: { accept: "text/plain, */*" },
    });
    if (res.status >= 500) policy = { rules: [], unreachable: true };
    else if (res.status >= 400) policy = { rules: [] };
    else policy = { rules: parseRobots(res.body) };
  } catch {
    policy = { rules: [], unreachable: true };
  }
  cache.set(origin, { at: Date.now(), policy });
  return policy;
}

/**
 * Whether the indexer may fetch `url`. File-hoster pages are always refused: links to them are
 * collected from third-party pages, never by visiting the hoster.
 */
export async function indexerMayFetch(url: string, http: HttpClient, signal?: AbortSignal): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (hosterIdForUrl(url)) return false;
  const policy = await policyFor(parsed.origin, http, signal);
  if (policy.unreachable) return false;
  return rulesAllow(policy.rules, parsed);
}

/** Test hook. */
export function clearRobotsCache(): void {
  cache.clear();
}
