import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeConfig } from "../src/core/config.js";
import type { HttpClient, HttpOptions } from "../src/core/http.js";
import { createLogger } from "../src/core/logger.js";
import { buildSources } from "../src/sources/index.js";
import { createQntmCoreSource, qntmCoreUrl } from "../src/sources/own-index.js";
import type { SourceContext } from "../src/sources/types.js";

const logger = createLogger({ module: "test" });

function fakeHttp(handler: (url: string, opts?: HttpOptions) => unknown): {
  http: HttpClient;
  calls: Array<{ url: string; opts?: HttpOptions }>;
} {
  const calls: Array<{ url: string; opts?: HttpOptions }> = [];
  const http: HttpClient = {
    async json<T>(url: string, opts?: HttpOptions): Promise<T> {
      calls.push({ url, opts });
      return handler(url, opts) as T;
    },
    async text(url: string) {
      calls.push({ url });
      return { status: 200, headers: new Headers(), body: "", url };
    },
    async buffer() {
      return { data: Buffer.from(""), headers: new Headers(), status: 200 };
    },
    async raw() {
      return new Response("", { status: 200 });
    },
  };
  return { http, calls };
}

const ctx = (http: HttpClient): SourceContext => ({
  config: normalizeConfig({}),
  http,
  logger,
  baseUrl: "http://localhost:7000",
});

const HASH_A = "a".repeat(40);
const HASH_B = "b".repeat(40);
const HASH_C = "c".repeat(40);
const HASH_D = "d".repeat(40);

test("qntm-core source maps own-index hits into supplementary torrent candidates", async () => {
  const { http, calls } = fakeHttp(() => ({
    hits: [
      {
        info_hash: HASH_A,
        title: "The.Matrix.1999.1080p.BluRay.x264-GROUP",
        total_size: 2_000_000_000,
        seeders: 42,
        kind: "movie",
        year: 1999,
        files: [{ path: "matrix.mkv", size: 2_000_000_000 }],
      },
      {
        info_hash: HASH_B,
        title: "The.Matrix.Reloaded.2003.720p.WEB-DL.x264-OTHER",
        total_size: 900_000_000,
        seeders: 3,
        kind: "movie",
        year: 2003,
      },
      {
        info_hash: HASH_C,
        title: "The.Matrix.1999.XXX.1080p",
        total_size: 1_000_000_000,
        seeders: 99,
        kind: "movie",
        year: 1999,
      },
      {
        info_hash: HASH_D,
        title: "Matrix.Music.2020.FLAC",
        total_size: 500_000_000,
        kind: "music",
      },
    ],
  }));
  const source = createQntmCoreSource("http://qntm-core:7010/");
  assert.equal(source.id, "qntm-core");
  assert.equal(source.protocol, "torrent");
  assert.equal(source.supports({ type: "movie", title: "The Matrix" }), true);
  assert.equal(source.supports({ type: "movie", title: "  " }), false);
  const rows = await source.search({ type: "movie", title: "The Matrix", year: 1999 }, ctx(http), 10);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!.url, /^http:\/\/qntm-core:7010\/search\?/);
  const url = new URL(calls[0]!.url);
  assert.equal(url.searchParams.get("q"), "The Matrix");
  assert.equal(url.searchParams.get("limit"), "20");
  assert.equal(calls[0]!.opts?.timeoutMs, 3000);
  assert.equal(calls[0]!.opts?.retries, 0);
  // Reloaded is year-mismatched, XXX is filtered in safe mode, music is not video.
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.infoHash, HASH_A);
  assert.ok(rows[0]!.magnet?.startsWith(`magnet:?xt=urn:btih:${HASH_A}&dn=`));
  assert.equal(rows[0]!.sourceId, "qntm-core");
  assert.equal(rows[0]!.sourceLabel, "QNTM Index");
  assert.equal(rows[0]!.size, 2_000_000_000);
  assert.equal(rows[0]!.seeders, 42);
  assert.equal(rows[0]!.fileCount, 1);
  assert.equal(rows[0]!.year, 1999);
  assert.equal(rows[0]!.adult, undefined);
});

test("qntm-core source checks series episodes and allows adult only when opted in", async () => {
  const { http } = fakeHttp(() => ({
    hits: [
      {
        info_hash: HASH_A,
        title: "Severance.S02E03.1080p.WEB-DL.x264-GRP",
        total_size: 1_500_000_000,
        seeders: 12,
        kind: "series",
        season: 2,
        episode: 3,
      },
      {
        info_hash: HASH_B,
        title: "Severance.S02E04.1080p.WEB-DL.x264-GRP",
        total_size: 1_500_000_000,
        kind: "series",
        season: 2,
        episode: 4,
      },
      {
        info_hash: HASH_C,
        title: "Severance.Adult.Parody.XXX.1080p",
        total_size: 1_000_000_000,
        kind: "movie",
      },
    ],
  }));
  const source = createQntmCoreSource("http://qntm-core:7010");
  const episode = await source.search({ type: "series", title: "Severance", season: 2, episode: 4 }, ctx(http), 10);
  assert.deepEqual(
    episode.map((row) => row.infoHash),
    [HASH_B],
  );
  const adult = await source.search({ type: "movie", title: "Severance", adult: true }, ctx(http), 10);
  assert.equal(adult.length, 1);
  assert.equal(adult[0]!.infoHash, HASH_C);
  assert.equal(adult[0]!.adult, true);
  assert.equal(adult[0]!.parsed.adult, true);
});

test("qntm-core source degrades to empty on failure and ignores malformed hits", async () => {
  const failing = fakeHttp(() => {
    throw new Error("connection refused");
  });
  const source = createQntmCoreSource("http://127.0.0.1:7010");
  assert.deepEqual(await source.search({ type: "movie", title: "Sintel" }, ctx(failing.http), 5), []);
  const malformed = fakeHttp(() => ({
    hits: [
      { info_hash: "not-a-hash", title: "Sintel.2010.1080p" },
      { info_hash: HASH_A, title: null },
      { info_hash: HASH_B, title: "Sintel.2010.1080p.BluRay.x264-GRP", kind: "movie" },
      { info_hash: HASH_C, title: "Completely.Other.Film.2001.1080p", kind: "movie" },
    ],
  }));
  const rows = await source.search({ type: "movie", title: "Sintel" }, ctx(malformed.http), 5);
  assert.deepEqual(
    rows.map((row) => row.infoHash),
    [HASH_B],
  );
});

test("QNTM_CORE_URL enables the source only when set to a valid http(s) URL", () => {
  const previous = process.env.QNTM_CORE_URL;
  try {
    delete process.env.QNTM_CORE_URL;
    assert.equal(qntmCoreUrl(), undefined);
    assert.equal(
      buildSources(normalizeConfig({})).some((source) => source.id === "qntm-core"),
      false,
      "source is off by default",
    );
    process.env.QNTM_CORE_URL = "ftp://example.com";
    assert.equal(qntmCoreUrl(), undefined);
    assert.equal(
      buildSources(normalizeConfig({})).some((source) => source.id === "qntm-core"),
      false,
    );
    process.env.QNTM_CORE_URL = "  http://127.0.0.1:7010/// ";
    assert.equal(qntmCoreUrl(), "http://127.0.0.1:7010");
    const configured = buildSources(normalizeConfig({}));
    assert.equal(configured.filter((source) => source.id === "qntm-core").length, 1);
  } finally {
    if (previous === undefined) delete process.env.QNTM_CORE_URL;
    else process.env.QNTM_CORE_URL = previous;
  }
});
