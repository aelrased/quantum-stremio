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
