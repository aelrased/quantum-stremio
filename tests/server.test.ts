import assert from "node:assert/strict";
import { test } from "node:test";
import { buildServer } from "../src/server/app.js";
import { normalizeConfig } from "../src/core/config.js";
import { createLogger } from "../src/core/logger.js";
import type { HttpClient, HttpOptions } from "../src/core/http.js";

const logger = createLogger({ module: "test" });

function fakeHttp(handler: (url: string, opts?: HttpOptions) => unknown): HttpClient {
  const make = (url: string, opts?: HttpOptions) => handler(url, opts);
  return {
    json: async <T>(url: string, opts?: HttpOptions): Promise<T> => make(url, opts) as T,
    text: async (url: string) => ({
      status: 200,
      headers: new Headers(),
      body: JSON.stringify(make(url)),
      url,
    }),
    buffer: async () => ({ data: Buffer.from(""), headers: new Headers(), status: 200 }),
    raw: async (url: string) => new Response(JSON.stringify(make(url)), { status: 200 }),
  };
}

test("manifest, health, catalog and stream routes respond", async () => {
  const http = fakeHttp((url) => {
    if (url.includes("cinemeta")) {
      if (url.includes("/meta/")) {
        return {
          meta: {
            id: "tt0133093",
            type: "movie",
            name: "The Matrix",
            year: "1999",
            poster: "https://example.com/poster.jpg",
          },
        };
      }
      return {
        metas: [
          { id: "tt0133093", type: "movie", name: "The Matrix", year: "1999" },
        ],
      };
    }
    if (url.includes("apibay.org")) {
      return [
        {
          id: "1",
          name: "The.Matrix.1999.1080p.BluRay.x264-GROUP",
          info_hash: "f".repeat(40),
          seeders: "500",
          size: "2000000000",
          category: "207",
        },
      ];
    }
    return {};
  });

  const app = buildServer({ http, logger, envConfig: normalizeConfig({}) });
  try {
    const health = await app.inject({ method: "GET", url: "/health" });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().ok, true);

    const manifest = await app.inject({ method: "GET", url: "/manifest.json" });
    assert.equal(manifest.statusCode, 200);
    const body = manifest.json();
    assert.equal(body.id, "community.quantum");
    assert.ok(body.resources.some((r: { name: string }) => r.name === "stream"));

    const catalog = await app.inject({ method: "GET", url: "/catalog/movie/quantum-movies/search=matrix.json" });
    assert.equal(catalog.statusCode, 200);
    assert.equal(catalog.json().metas[0].id, "tt0133093");

    const stream = await app.inject({ method: "GET", url: "/stream/movie/tt0133093.json" });
    assert.equal(stream.statusCode, 200);
    const streams = stream.json().streams;
    assert.ok(streams.length >= 1);
    assert.equal(streams[0].infoHash, "f".repeat(40));
  } finally {
    await app.close();
  }
});

test("a config-prefixed manifest round-trips the config name", async () => {
  const config = normalizeConfig({ name: "My Quantum" });
  const encoded = Buffer.from(JSON.stringify({ name: "My Quantum", v: 1 })).toString("base64url");
  const app = buildServer({ http: fakeHttp(() => ({})), logger, envConfig: normalizeConfig({}) });
  try {
    const res = await app.inject({ method: "GET", url: `/${encoded}/manifest.json` });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().name, "My Quantum");
    assert.equal(config.name, "My Quantum");
  } finally {
    await app.close();
  }
});

test("adult and file catalogs stay out of the default manifest", async () => {
  const http = fakeHttp(() => ({}));
  const plain = buildServer({ http, logger, envConfig: normalizeConfig({}) });
  const optedIn = buildServer({ http, logger, envConfig: normalizeConfig({ adult: { enabled: true } }) });
  try {
    const manifesto = (await plain.inject({ url: "/manifest.json" })).json();
    assert.ok(!manifesto.catalogs.some((catalog: { id: string }) => catalog.id.startsWith("quantum-adult")));
    assert.ok(!manifesto.catalogs.some((catalog: { id: string }) => catalog.id.startsWith("quantum-files")));
    assert.equal(manifesto.behaviorHints.adult, undefined);

    const withAdult = (await optedIn.inject({ url: "/manifest.json" })).json();
    assert.ok(withAdult.catalogs.some((catalog: { id: string }) => catalog.id === "quantum-adult"));
    assert.equal(withAdult.behaviorHints.adult, true);

    assert.equal((await plain.inject({ url: "/leaks" })).statusCode, 404);
    assert.equal((await plain.inject({ url: "/api/leaks" })).statusCode, 404);

    const status = await plain.inject({ url: "/api/files/status" });
    assert.equal(status.statusCode, 200);
    assert.equal(typeof status.json().entries, "number");

    const icon = await plain.inject({ url: "/assets/icon.png" });
    assert.equal(icon.statusCode, 200);
    assert.equal(icon.headers["content-type"], "image/png");
  } finally {
    await plain.close();
    await optedIn.close();
  }
});

test("posters are rewritten through the image proxy", async () => {
  const base = fakeHttp((url) => {
    if (url.includes("cinemeta")) {
      return {
        metas: [
          { id: "tt0133093", type: "movie", name: "The Matrix", year: "1999", poster: "https://example.com/poster.jpg" },
        ],
      };
    }
    return {};
  });
  const http: HttpClient = {
    ...base,
    raw: async () =>
      new Response(Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        status: 200,
        headers: { "content-type": "image/png" },
      }),
  };
  const app = buildServer({ http, logger, envConfig: normalizeConfig({}) });
  try {
    const { seal } = await import("../src/core/tokens.js");
    const token = seal({ u: "https://example.com/poster.jpg" });
    const image = await app.inject({ url: `/img/${token}` });
    assert.equal(image.statusCode, 200);
    assert.equal(image.headers["content-type"], "image/png");
    assert.equal((await app.inject({ url: "/img/broken" })).statusCode, 400);

    const catalog = await app.inject({ url: "/catalog/movie/quantum-movies/search=matrix.json" });
    assert.equal(catalog.statusCode, 200);
    assert.match(catalog.json().metas[0].poster, /\/img\//);
  } finally {
    await app.close();
  }
});

test("subtitles, install panel and configurator surfaces are wired", async () => {
  const http = fakeHttp((url) => {
    if (url.includes("opensubtitles-v3")) {
      return { subtitles: [{ id: "sub-1", lang: "en", url: "https://example.com/sub.srt" }] };
    }
    return {};
  });
  const app = buildServer({ http, logger, envConfig: normalizeConfig({}) });
  const off = buildServer({ http, logger, envConfig: normalizeConfig({ subtitles: false }) });
  try {
    const subs = await app.inject({ url: "/subtitles/movie/tt0133093.json" });
    assert.equal(subs.statusCode, 200);
    assert.equal(subs.json().subtitles.length, 1);

    const manifest = (await off.inject({ url: "/manifest.json" })).json();
    assert.ok(!manifest.resources.some((resource: { name: string }) => resource.name === "subtitles"));
    const none = await off.inject({ url: "/subtitles/movie/tt0133093.json" });
    assert.deepEqual(none.json(), { subtitles: [] });

    const landing = await app.inject({ url: "/" });
    assert.ok(landing.body.includes("Download manifest"));
    assert.ok(landing.body.includes("install"));
    const configure = await app.inject({ url: "/configure" });
    for (const needle of ['id="debridOrder"', 'id="torznab"', 'id="srcApibay"', 'id="download"']) {
      assert.ok(configure.body.includes(needle), needle);
    }
  } finally {
    await app.close();
    await off.close();
  }
});

test("SEO, assets and footer surfaces are served", async () => {
  const app = buildServer({ http: fakeHttp(() => ({})), logger, envConfig: normalizeConfig({}) });
  try {
    const robots = await app.inject({ url: "/robots.txt" });
    assert.equal(robots.statusCode, 200);
    assert.match(robots.body, /Disallow: \/files/);
    assert.match(robots.body, /Sitemap: .*\/sitemap\.xml/);

    const sitemap = await app.inject({ url: "/sitemap.xml" });
    assert.equal(sitemap.statusCode, 200);
    assert.match(sitemap.body, /<urlset/);

    const webp = await app.inject({ url: "/assets/icon.webp" });
    assert.equal(webp.statusCode, 200);
    assert.equal(webp.headers["content-type"], "image/webp");

    const home = await app.inject({ url: "/" });
    assert.ok(home.body.includes("site-footer"));
    assert.ok(home.body.includes("assets/icon.webp"));
    assert.ok(home.body.includes("Skip to content"));
    assert.ok(home.body.includes("files indexed") || home.body.includes("Index warming up"));
  } finally {
    await app.close();
  }
});
