import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface StaticAsset {
  body: Buffer;
  type: string;
  /** Short content hash, used as a cache-busting query string. */
  hash: string;
}

const TYPES: Record<string, string> = {
  "icon.png": "image/png",
  "icon.webp": "image/webp",
  "background.svg": "image/svg+xml",
  "site.css": "text/css; charset=utf-8",
  "site.js": "text/javascript; charset=utf-8",
  "qr.js": "text/javascript; charset=utf-8",
  "configure.js": "text/javascript; charset=utf-8",
  "files.js": "text/javascript; charset=utf-8",
};

function load(name: string): StaticAsset | undefined {
  try {
    const body = readFileSync(fileURLToPath(new URL(`../../assets/${name}`, import.meta.url)));
    const hash = createHash("sha256").update(body).digest("hex").slice(0, 10);
    return { body, type: TYPES[name] ?? "application/octet-stream", hash };
  } catch {
    // Assets are optional in constrained deployments; routes answer 404 instead.
    return undefined;
  }
}

export const ASSETS: ReadonlyMap<string, StaticAsset> = new Map(
  Object.keys(TYPES).flatMap((name) => {
    const asset = load(name);
    return asset ? [[name, asset] as const] : [];
  }),
);

/** Versioned URL for a bundled asset, so it can be cached as immutable. */
export function assetUrl(baseUrl: string, name: string): string {
  const asset = ASSETS.get(name);
  return `${baseUrl}/assets/${name}${asset ? `?v=${asset.hash}` : ""}`;
}
