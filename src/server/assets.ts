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
  // Sized copies of the icon: pages use these instead of the 512 px originals (kept for old links).
  "icon-64.png": "image/png",
  "icon-64.webp": "image/webp",
  "icon-180.png": "image/png",
  "icon-192.png": "image/png",
  "icon-256.png": "image/png",
  "icon-512.png": "image/png",
  "adult-cover.png": "image/png",
  "quantum-discover.apk": "application/vnd.android.package-archive",
  "background.svg": "image/svg+xml",
  "site.css": "text/css; charset=utf-8",
  "site.js": "text/javascript; charset=utf-8",
  "qr.js": "text/javascript; charset=utf-8",
  "configure.js": "text/javascript; charset=utf-8",
  "files.js": "text/javascript; charset=utf-8",
  "file-search.js": "text/javascript; charset=utf-8",
  "app.css": "text/css; charset=utf-8",
  "app.js": "text/javascript; charset=utf-8",
  "hls.min.js": "text/javascript; charset=utf-8",
};

/** Vendor browser bundles read from node_modules when not copied into assets/. */
const NODE_ASSETS: Record<string, string> = {
  "hls.min.js": "../../node_modules/hls.js/dist/hls.min.js",
};

function load(name: string): StaticAsset | undefined {
  const candidates = [`../../assets/${name}`, ...(NODE_ASSETS[name] ? [NODE_ASSETS[name] as string] : [])];
  for (const relative of candidates) {
    try {
      const body = readFileSync(fileURLToPath(new URL(relative, import.meta.url)));
      const hash = createHash("sha256").update(body).digest("hex").slice(0, 10);
      return { body, type: TYPES[name] ?? "application/octet-stream", hash };
    } catch {
      // Try the next location; missing assets are omitted and routes answer 404 instead.
    }
  }
  return undefined;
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
