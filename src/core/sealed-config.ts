import { open, seal } from "./tokens.js";
import type { Config } from "./types.js";

/**
 * Encrypted addon links (ADR 0003).
 *
 * A plain link carries the config as base64url JSON, so anyone who sees the link can read the
 * debrid keys in it. A sealed link carries the same document encrypted with the server's
 * AES-256-GCM secret (the one play tokens use). Sealed segments always contain a "." and base64url
 * never does, so both kinds are told apart without a flag and old links keep working.
 *
 * Opening a sealed link's Configure page shows the settings with every secret replaced by
 * SECRET_MASK. When the visitor saves, masked values are restored from the original sealed link —
 * but only into the same place, next to the same URL or user name — so holding a link lets you
 * change its settings without ever reading its keys.
 */

export const SECRET_MASK = "__quantum_saved__";

const KIND = "cfg";

const SECRET_NAMES = new Set(["key", "password", "apiKey", "token", "smgCookie"]);
const IDENTITY_FIELDS = ["url", "username", "user"] as const;

export function isSealedSegment(segment: string): boolean {
  return segment.includes(".");
}

export function sealConfig(config: Config): string {
  return seal({ k: KIND, c: config });
}

/** The raw config document inside a sealed segment; throws if it is not one of ours. */
export function openSealedConfig(segment: string): unknown {
  const payload = open<{ k?: string; c?: unknown }>(segment);
  if (payload?.k !== KIND || !payload.c || typeof payload.c !== "object") throw new Error("Not a config token");
  return payload.c;
}

function isSecretPath(path: readonly string[]): boolean {
  const last = path[path.length - 1] ?? "";
  if (path.length === 2 && path[0] === "debrid") return true;
  if (path.length === 2 && path[0] === "listKeys") return true;
  if (path.length === 2 && path[0] === "adult" && last === "tpdb") return true;
  return SECRET_NAMES.has(last);
}

type Json = unknown;

function isObject(value: Json): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A copy of the config with every credential replaced by SECRET_MASK. */
export function maskSecrets<T>(config: T): T {
  const walk = (node: Json, path: string[]): Json => {
    if (Array.isArray(node)) return node.map((item, i) => walk(item, [...path, String(i)]));
    if (isObject(node)) {
      const out: Record<string, Json> = {};
      for (const [key, value] of Object.entries(node)) {
        out[key] =
          typeof value === "string" && value && isSecretPath([...path, key])
            ? SECRET_MASK
            : walk(value, [...path, key]);
      }
      return out;
    }
    return node;
  };
  return walk(config, []) as T;
}

/**
 * Put back masked secrets from `base`. Array items are matched by `url` when they have one, and a
 * secret is only restored when the object's other plain values (URL, user name) still match the
 * original — so a masked key cannot be pointed at a different server. Anything that cannot be
 * restored is dropped.
 */
export function restoreSecrets(input: Json, base: Json): Json {
  const walk = (node: Json, original: Json, path: string[]): Json => {
    if (Array.isArray(node)) {
      const originals = Array.isArray(original) ? original : [];
      return node.map((item, i) => {
        const match =
          isObject(item) && typeof item.url === "string"
            ? originals.find((candidate) => isObject(candidate) && candidate.url === item.url)
            : originals[i];
        return walk(item, match, [...path, String(i)]);
      });
    }
    if (!isObject(node)) return node === SECRET_MASK ? undefined : node;
    const source = isObject(original) ? original : undefined;
    // Where a secret is sent is decided by its URL or user name: those must be unchanged.
    const siblingsMatch =
      source !== undefined &&
      IDENTITY_FIELDS.every((field) => node[field] === undefined || node[field] === source[field]);
    const out: Record<string, Json> = {};
    for (const [key, value] of Object.entries(node)) {
      if (value === SECRET_MASK) {
        const before = source?.[key];
        if (siblingsMatch && isSecretPath([...path, key]) && typeof before === "string" && before !== SECRET_MASK)
          out[key] = before;
        continue;
      }
      out[key] = walk(value, source?.[key], [...path, key]);
    }
    return out;
  };
  return walk(input, base, []);
}
