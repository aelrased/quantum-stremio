/**
 * Smoke test a running Quantum server: `npm run smoke -- https://qntm.sh [--deep] [--version 1.6.1]`.
 *
 * The shallow checks need no network beyond the server itself, so CI runs them against a freshly
 * built server. `--deep` adds checks that depend on public sources (streams for a well-known
 * film, a working file preview); run it after each production deploy. Exits non-zero on failure.
 */

interface Check {
  name: string;
  run: () => Promise<void>;
}

const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) ?? "http://127.0.0.1:7000").replace(/\/+$/, "");
const deep = args.includes("--deep");
const versionIndex = args.indexOf("--version");
const expectedVersion = versionIndex >= 0 ? args[versionIndex + 1] : undefined;

// Q6.1 PWA budgets (measured on qntm.sh v1.13.1, 2026-12-17). The TTI and player-start
// values are deterministic protocol-level proxies, not browser paint timings: a simulated
// mid-range mobile link is modelled as 1.6 Mbit/s downlink with a 150 ms RTT.
const PWA_PAGE_WEIGHT_BUDGET = 250_000;
const PWA_TTI_PROXY_BUDGET_MS = 2_000;
const PWA_PLAYER_PROXY_BUDGET_MS = 2_500;
const THROTTLE_BYTES_PER_SEC = 200_000;
const THROTTLE_RTT_MS = 150;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function get(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${base}${path}`, { redirect: "manual", signal: AbortSignal.timeout(30_000), ...init });
}

async function json<T>(path: string, init?: RequestInit): Promise<{ res: Response; body: T }> {
  const res = await get(path, init);
  return { res, body: (await res.json()) as T };
}

const checks: Check[] = [
  {
    name: "health is ok and reports routes",
    run: async () => {
      const { res, body } = await json<{ ok?: boolean; version?: string; routes?: unknown[]; sources?: unknown[] }>(
        "/health",
      );
      assert(res.status === 200 && body.ok === true, `status ${res.status}`);
      assert(Array.isArray(body.routes) && Array.isArray(body.sources), "routes/sources missing");
      if (expectedVersion) assert(body.version === expectedVersion, `version ${body.version} ≠ ${expectedVersion}`);
    },
  },
  {
    name: "manifest is a valid Stremio manifest",
    run: async () => {
      const { res, body } = await json<{ id?: string; version?: string; resources?: unknown[]; catalogs?: unknown[] }>(
        "/manifest.json",
      );
      assert(res.status === 200, `status ${res.status}`);
      assert(body.id && body.version && Array.isArray(body.resources), "id/version/resources missing");
      assert(JSON.stringify(body.resources).includes("stream"), "no stream resource");
      assert(res.headers.get("access-control-allow-origin") === "*", "CORS header missing");
    },
  },
  {
    name: "configure page renders with its scripts under a strict CSP",
    run: async () => {
      const res = await get("/configure");
      const html = await res.text();
      assert(res.status === 200, `status ${res.status}`);
      const csp = res.headers.get("content-security-policy") ?? "";
      assert(/script-src 'self'/.test(csp) && !/unsafe-inline/.test(csp.split("script-src")[1] ?? ""), "CSP weakened");
      for (const id of ["checkKeys", "qr-toggle", "debridOrder", "sealLink"]) {
        assert(html.includes(`id="${id}"`), `#${id} missing`);
      }
      const assets = [...html.matchAll(/(?:src|href)="(?:https?:\/\/[^/"]+)?(\/assets\/[^"]+)"/g)].map((m) => m[1]);
      assert(assets.length >= 3, "assets missing");
      for (const asset of new Set(assets)) {
        const a = await get(asset as string);
        assert(a.status === 200, `${asset} → ${a.status}`);
        await a.arrayBuffer();
      }
    },
  },
  {
    name: "file search, status, privacy and OpenSearch pages render",
    run: async () => {
      for (const path of ["/files", "/files?q=matrix", "/status", "/privacy", "/opensearch.xml", "/"]) {
        const res = await get(path);
        assert(res.status === 200, `${path} → ${res.status}`);
        await res.arrayBuffer();
      }
    },
  },
  {
    name: "API endpoints answer and reject bad input",
    run: async () => {
      const keys = await json<{ results?: object }>("/api/keys/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert(keys.res.status === 200 && keys.body.results, `keys/check ${keys.res.status}`);
      assert((await get("/files/preview/not-a-token")).status === 400, "preview accepted a bad token");
      assert((await get("/img/not-a-token")).status === 400, "image proxy accepted a bad token");
      const files = await json<{ results?: unknown[] }>("/api/files?q=matrix");
      assert(files.res.status === 200 && Array.isArray(files.body.results), "api/files shape");
    },
  },
  {
    name: "rate limit headers are present",
    run: async () => {
      const res = await get("/configure");
      await res.arrayBuffer();
      assert(res.headers.get("ratelimit-limit") || res.headers.get("x-ratelimit-limit"), "no rate limit headers");
    },
  },
  {
    name: "companion PWA shell, manifest, service worker and local search API answer",
    run: async () => {
      const page = await get("/app");
      assert(page.status === 200, `/app → ${page.status}`);
      const html = await page.text();
      const csp = page.headers.get("content-security-policy") ?? "";
      assert(/script-src 'self'/.test(csp) && !/unsafe-inline/.test(csp), "PWA CSP weakened");
      assert(html.includes('rel="manifest"') && html.includes('id="appdata"'), "PWA markers missing");
      const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
        .map((match) => match[1] as string)
        .filter((asset) => asset.includes("app.") || asset.includes("icon-64") || asset.includes("icon-180"));
      for (const asset of new Set(assets)) {
        const res = await get(asset);
        assert(res.status === 200, `${asset} → ${res.status}`);
        await res.arrayBuffer();
      }
      const hls = await get("/assets/hls.min.js");
      assert(hls.status === 200, `hls.min.js → ${hls.status}`);
      await hls.arrayBuffer();
      const manifest = await json<{ start_url?: string; scope?: string; display?: string; icons?: unknown[] }>(
        "/app/manifest.webmanifest",
      );
      assert(
        manifest.res.status === 200 &&
          manifest.body.start_url === "/app" &&
          manifest.body.scope === "/app" &&
          manifest.body.display === "standalone",
        "PWA manifest invalid",
      );
      assert(Array.isArray(manifest.body.icons) && manifest.body.icons.length >= 2, "PWA icons missing");
      const sw = await get("/app/sw.js");
      assert(sw.status === 200 && sw.headers.get("service-worker-allowed") === "/app", "service worker headers");
      await sw.arrayBuffer();
      const boot = await json<{ config?: { providers?: unknown[] }; links?: { manifestUrl?: string } }>(
        "/api/app/bootstrap",
      );
      assert(boot.res.status === 200 && Array.isArray(boot.body.config?.providers), "bootstrap shape");
      const search = await json<{ results?: unknown[]; mode?: string }>("/api/app/search?q=matrix&indexOnly=1&limit=3");
      assert(
        search.res.status === 200 && Array.isArray(search.body.results) && search.body.mode === "safe",
        "companion search shape",
      );
    },
  },
];

if (deep) {
  checks.push(
    {
      name: "streams for The Matrix (public sources)",
      run: async () => {
        const { res, body } = await json<{ streams?: unknown[] }>("/stream/movie/tt0133093.json");
        assert(res.status === 200, `status ${res.status}`);
        assert((body.streams?.length ?? 0) >= 5, `only ${body.streams?.length ?? 0} streams`);
      },
    },
    {
      name: "no public source fails every request",
      run: async () => {
        // A TV episode exercises EZTV; the film above covered YTS and the rest.
        await (await get("/stream/series/tt0386676:2:1.json")).arrayBuffer();
        const { body } = await json<{ sources?: Array<{ id: string; requests: number; errorRate: number }> }>(
          "/health",
        );
        const dead = (body.sources ?? []).filter((s) => s.requests >= 1 && s.errorRate >= 1).map((s) => s.id);
        assert(!dead.length, `failing: ${dead.join(", ")}`);
      },
    },
    {
      name: "performance budgets (warm stream ≤ 2 s, file search ≤ 2 s, Configure ≤ 200 KB)",
      run: async () => {
        const timed = async (path: string) => {
          const started = Date.now();
          await (await get(path)).arrayBuffer();
          return Date.now() - started;
        };
        // The Matrix was just searched above, so this one is served warm.
        const warm = await timed("/stream/movie/tt0133093.json");
        assert(warm <= 2_000, `warm stream took ${warm} ms`);
        const files = await timed("/files?q=matrix");
        assert(files <= 2_000, `file search took ${files} ms`);
        const page = await get("/configure");
        const html = await page.text();
        let bytes = html.length;
        const assets = new Set(
          [...html.matchAll(/(?:src|href)="(?:https?:\/\/[^/"]+)?(\/assets\/[^"]+)"/g)]
            .map((m) => m[1] as string)
            .filter((a) => !a.includes("icon-180")),
        );
        for (const asset of assets) bytes += (await (await get(asset)).arrayBuffer()).byteLength;
        assert(bytes <= 200_000, `Configure weighs ${Math.round(bytes / 1000)} KB`);
      },
    },
    {
      name: "PWA budgets (page weight ≤ 250 KB, TTI proxy ≤ 2 s, player start proxy ≤ 2.5 s)",
      run: async () => {
        const started = Date.now();
        const page = await get("/app");
        assert(page.status === 200, `/app → ${page.status}`);
        const html = await page.text();
        const htmlBytes = Buffer.byteLength(html);
        const assets = [
          ...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1] as string)),
        ];
        const sizes = await Promise.all(
          assets.map(async (asset) => {
            const res = await get(asset);
            assert(res.status === 200, `${asset} → ${res.status}`);
            return [asset, (await res.arrayBuffer()).byteLength] as const;
          }),
        );
        const criticalBytes =
          htmlBytes +
          sizes
            .filter(([asset]) => /\/(?:app\.(?:js|css))(?:\?|$)/.test(asset))
            .reduce((total, [, bytes]) => total + bytes, 0);
        const pageWeight = htmlBytes + sizes.reduce((total, [, bytes]) => total + bytes, 0);
        const ttiProxyMs = Math.round(THROTTLE_RTT_MS + (criticalBytes / THROTTLE_BYTES_PER_SEC) * 1000);
        const boot = await Promise.all([
          get("/api/app/bootstrap").then(async (res) => {
            assert(res.status === 200, `/api/app/bootstrap → ${res.status}`);
            await res.arrayBuffer();
          }),
          get("/api/app/search?q=matrix&indexOnly=1&limit=3").then(async (res) => {
            assert(res.status === 200, `/api/app/search → ${res.status}`);
            await res.arrayBuffer();
          }),
        ]);
        void boot;
        const playerStartProxyMs = Math.max(ttiProxyMs, Date.now() - started);
        assert(
          pageWeight <= PWA_PAGE_WEIGHT_BUDGET,
          `/app weighs ${pageWeight} bytes (budget ${PWA_PAGE_WEIGHT_BUDGET})`,
        );
        assert(ttiProxyMs <= PWA_TTI_PROXY_BUDGET_MS, `TTI proxy ${ttiProxyMs} ms (budget ${PWA_TTI_PROXY_BUDGET_MS})`);
        assert(
          playerStartProxyMs <= PWA_PLAYER_PROXY_BUDGET_MS,
          `player start proxy ${playerStartProxyMs} ms (budget ${PWA_PLAYER_PROXY_BUDGET_MS})`,
        );
      },
    },
    {
      name: "a file preview loads",
      run: async () => {
        for (const mode of ["safe", "adult"]) {
          const res = await get("/files", { headers: { cookie: `qntm_mode=${mode}` } });
          const html = await res.text();
          const preview = html.match(/(\/files\/preview\/[^"]+)"/)?.[1];
          if (!preview) continue;
          const image = await get(preview);
          assert(image.status === 200, `preview → ${image.status}`);
          assert((image.headers.get("content-type") ?? "").startsWith("image/"), "preview is not an image");
          await image.arrayBuffer();
          return;
        }
        throw new Error("no previews on the files page");
      },
    },
  );
}

let failed = 0;
for (const check of checks) {
  const started = Date.now();
  try {
    await check.run();
    console.log(`ok    ${check.name} (${Date.now() - started} ms)`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${check.name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(`${checks.length - failed}/${checks.length} checks passed against ${base}`);
process.exit(failed ? 1 : 0);
