import assert from "node:assert/strict";
import { test } from "node:test";
import type { HttpClient, HttpOptions } from "../src/core/http.js";
import { HttpError } from "../src/core/http.js";
import { parseReleaseName } from "../src/core/title.js";
import { checkDebridKeys } from "../src/debrid/account.js";
import { realDebridProvider, resetRealDebridCachesForTests } from "../src/debrid/realdebrid.js";
import type { Candidate } from "../src/core/types.js";

const logger = { debug() {}, info() {}, warn() {}, error() {} } as never;

function candidate(): Candidate {
  const title = "The.Matrix.1999.1080p.BluRay.x264-GRP";
  return {
    key: "t:fixture",
    title,
    parsed: parseReleaseName(title),
    protocol: "torrent",
    sourceId: "test",
    sourceLabel: "Test",
    infoHash: "a".repeat(40),
  };
}

function ctx(http: HttpClient, key = ["fixture", "rd", "key"].join("-"), signal?: AbortSignal) {
  return { http, logger, key, baseUrl: "https://qntm.sh", ...(signal ? { signal } : {}) };
}

function jsonHttp(
  handler: (url: string, opts?: HttpOptions) => unknown,
): HttpClient & { calls: Array<{ url: string; opts?: HttpOptions }> } {
  const calls: Array<{ url: string; opts?: HttpOptions }> = [];
  return {
    calls,
    async json<T>(url: string, opts?: HttpOptions): Promise<T> {
      calls.push({ url, opts });
      return handler(url, opts) as T;
    },
    async text(url: string) {
      return { status: 200, headers: new Headers(), body: "", url };
    },
    async buffer() {
      return { data: Buffer.from(""), headers: new Headers(), status: 200 };
    },
    async raw(url: string) {
      return new Response("", { status: 200, url });
    },
  };
}

test("Real-Debrid: expired/invalid key fails clearly before any add", async () => {
  resetRealDebridCachesForTests();
  const http = jsonHttp((url) => {
    throw new HttpError("HTTP 401", 401, JSON.stringify({ error: "bad_token" }), url, new Headers());
  });
  const key = ["expired", "rd"].join("-");
  await assert.rejects(
    realDebridProvider.resolve(candidate(), { type: "movie", title: "The Matrix" }, ctx(http, key), {
      timeoutMs: 10_000,
    }),
    /Real-Debrid: key rejected or expired.*HTTP 401/,
  );
  assert.ok(!http.calls.some((call) => call.url.includes("/torrents/addMagnet")), "no blind add on a bad key");

  const checkHttp = {
    raw: async () => new Response(JSON.stringify({ error: "bad_token" }), { status: 401 }),
  } as unknown as HttpClient;
  const checks = await checkDebridKeys({ realdebrid: key }, checkHttp);
  assert.deepEqual(checks.realdebrid, { ok: false, error: "Key rejected" });
});

test("Real-Debrid: cache checks retry 429 with Retry-After and return cached files", async () => {
  resetRealDebridCachesForTests();
  const hash = "ab".repeat(20);
  let calls = 0;
  const http = jsonHttp((url) => {
    calls += 1;
    if (calls === 1) {
      throw new HttpError("HTTP 429", 429, "", url, new Headers({ "retry-after": "0" }));
    }
    return { [hash]: { rd: [{ 1: { filename: "Scene.1080p.mkv", filesize: 1234 } }] } };
  });
  const map = await realDebridProvider.checkCached([hash], ctx(http));
  assert.equal(calls, 2, "429 is retried once");
  assert.equal(map.get(hash)?.cached, true);
  assert.equal(map.get(hash)?.files?.[0]?.id, 1);
  assert.equal(map.get(hash)?.files?.[0]?.name, "Scene.1080p.mkv");
});

test("Real-Debrid: 429 on addMagnet retries once and resolves without duplicate adds", async () => {
  resetRealDebridCachesForTests();
  let addCalls = 0;
  let successfulAdds = 0;
  const http = jsonHttp((url, opts) => {
    if (url.includes("/torrents?limit=100")) return [];
    if (url.includes("/torrents/addMagnet")) {
      addCalls += 1;
      if (addCalls === 1) {
        throw new HttpError(
          "HTTP 429",
          429,
          JSON.stringify({ error: "too_many_requests" }),
          url,
          new Headers({ "retry-after": "0" }),
        );
      }
      successfulAdds += 1;
      return { id: "RD1" };
    }
    if (url.includes("/torrents/selectFiles/")) return {};
    if (url.includes("/torrents/info/")) {
      return {
        id: "RD1",
        hash: "a".repeat(40),
        status: "downloaded",
        files: [{ id: 1, path: "/Scene.1080p.mkv", bytes: 1234, selected: 1 }],
        links: ["https://rd.example/link"],
      };
    }
    if (url.includes("/unrestrict/link")) {
      return { download: "https://cdn.rd.example/Scene.1080p.mkv", filename: "Scene.1080p.mkv", filesize: 1234 };
    }
    return {};
  });
  // Form posts carry URLSearchParams bodies.
  assert.ok(http.calls.length === 0);
  const resolved = await realDebridProvider.resolve(candidate(), { type: "movie", title: "The Matrix" }, ctx(http), {
    timeoutMs: 10_000,
  });
  assert.equal(resolved.url, "https://cdn.rd.example/Scene.1080p.mkv");
  assert.equal(addCalls, 2, "one 429 attempt + one retry");
  assert.equal(successfulAdds, 1, "only one torrent is actually added");
});

test("Real-Debrid: list timeout mid-flow does not blind-add a duplicate torrent", async () => {
  resetRealDebridCachesForTests();
  const http = jsonHttp((url) => {
    if (url.includes("/torrents?limit=100")) throw new Error("The operation was aborted due to timeout");
    return {};
  });
  await assert.rejects(
    realDebridProvider.resolve(candidate(), { type: "movie", title: "The Matrix" }, ctx(http), {
      timeoutMs: 10_000,
    }),
    /Real-Debrid could not read your torrent list \(nothing was added\).*timeout/,
  );
  assert.ok(!http.calls.some((call) => call.url.includes("/torrents/addMagnet")));
});

test("Real-Debrid: malformed add response, empty files and empty links fail cleanly", async () => {
  resetRealDebridCachesForTests();
  const malformed = jsonHttp((url) => {
    if (url.includes("/torrents?limit=100")) return [];
    if (url.includes("/torrents/addMagnet")) return {};
    return {};
  });
  await assert.rejects(
    realDebridProvider.resolve(
      candidate(),
      { type: "movie", title: "The Matrix" },
      ctx(malformed, ["malformed", "key"].join("-")),
      {
        timeoutMs: 10_000,
      },
    ),
    /Real-Debrid did not return a torrent id/,
  );

  resetRealDebridCachesForTests();
  const noFiles = jsonHttp((url) => {
    if (url.includes("/torrents?limit=100")) return [];
    if (url.includes("/torrents/addMagnet")) return { id: "RD2" };
    if (url.includes("/torrents/selectFiles/")) return {};
    if (url.includes("/torrents/info/")) return { id: "RD2", status: "downloaded", files: [], links: [] };
    return {};
  });
  await assert.rejects(
    realDebridProvider.resolve(
      candidate(),
      { type: "movie", title: "The Matrix" },
      ctx(noFiles, ["nofiles", "key"].join("-")),
      {
        timeoutMs: 10_000,
      },
    ),
    /contains no video files/,
  );

  resetRealDebridCachesForTests();
  const noLinks = jsonHttp((url) => {
    if (url.includes("/torrents?limit=100")) return [];
    if (url.includes("/torrents/addMagnet")) return { id: "RD3" };
    if (url.includes("/torrents/selectFiles/")) return {};
    if (url.includes("/torrents/info/")) {
      return {
        id: "RD3",
        status: "downloaded",
        files: [{ id: 1, path: "/Scene.1080p.mkv", bytes: 100, selected: 1 }],
        links: [],
      };
    }
    return {};
  });
  await assert.rejects(
    realDebridProvider.resolve(
      candidate(),
      { type: "movie", title: "The Matrix" },
      ctx(noLinks, ["nolinks", "key"].join("-")),
      {
        timeoutMs: 10_000,
      },
    ),
    /returned no download links/,
  );
});

test("Real-Debrid: invalid JSON and info timeout propagate as clear errors", async () => {
  resetRealDebridCachesForTests();
  const badJson = jsonHttp((url) => {
    throw new HttpError(`Invalid JSON from api.real-debrid.com/rest/1.0/torrents`, 200, "<html>", url, new Headers());
  });
  await assert.rejects(
    realDebridProvider.resolve(
      candidate(),
      { type: "movie", title: "The Matrix" },
      ctx(badJson, ["badjson", "key"].join("-")),
      {
        timeoutMs: 10_000,
      },
    ),
    /Invalid JSON/,
  );

  resetRealDebridCachesForTests();
  const infoTimeout = jsonHttp((url) => {
    if (url.includes("/torrents?limit=100")) return [];
    if (url.includes("/torrents/addMagnet")) return { id: "RD3" };
    if (url.includes("/torrents/selectFiles/")) return {};
    if (url.includes("/torrents/info/")) throw new Error("timed out");
    return {};
  });
  await assert.rejects(
    realDebridProvider.resolve(
      candidate(),
      { type: "movie", title: "The Matrix" },
      ctx(infoTimeout, ["timeout", "key"].join("-")),
      {
        timeoutMs: 10_000,
      },
    ),
    /timed out/,
  );
  assert.ok(!infoTimeout.calls.some((call) => call.url.includes("/unrestrict/link")), "no partial link returned");
});

test("Real-Debrid: empty cache results are reported uncached and empty hash checks are a no-op", async () => {
  resetRealDebridCachesForTests();
  const http = jsonHttp(() => ({}));
  const empty = await realDebridProvider.checkCached([], ctx(http, ["empty", "key"].join("-")));
  assert.equal(empty.size, 0);
  const hash = "cd".repeat(20);
  const map = await realDebridProvider.checkCached([hash], ctx(http, ["empty", "key"].join("-")));
  assert.deepEqual(map.get(hash), { cached: false });
});
