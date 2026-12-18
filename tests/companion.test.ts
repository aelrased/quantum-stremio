import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encodeConfig, normalizeConfig } from "../src/core/config.js";
import type { HttpClient, HttpOptions } from "../src/core/http.js";
import { createLogger } from "../src/core/logger.js";
import { setImageHostResolverForTests } from "../src/core/images.js";
import { sealConfig } from "../src/core/sealed-config.js";
import { buildServer } from "../src/server/app.js";
import { rateGroupFor } from "../src/server/rate-limit.js";
import { hosterHasLogin } from "../src/sources/hosters/index.js";

const logger = createLogger({ module: "test" });
setImageHostResolverForTests(async () => ["203.0.113.10"]);

function fakeHttp(handler: (url: string, opts?: HttpOptions) => unknown): HttpClient & { calls: string[] } {
  const calls: string[] = [];
  const make = (url: string, opts?: HttpOptions) => {
    calls.push(url);
    return handler(url, opts);
  };
  return {
    calls,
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

function indexFixture(): { path: string; dir: string; entries: unknown[] } {
  const dir = mkdtempSync(join(tmpdir(), "quantum-companion-"));
  const path = join(dir, "index.json");
  const entries = [
    {
      url: "https://filejoker.net/abc123/The.Matrix.1999.1080p.WEB-DL.x264-GRP.mkv",
      title: "The.Matrix.1999.1080p.WEB-DL.x264-GRP.mkv",
      hoster: "filejoker",
      source: "RlsBB Movies",
      addedAt: 2_000_000_000_000,
      image: "https://images.example/matrix.jpg",
    },
    {
      url: "https://filejoker.net/def456/Brazzers.Exxtra.25.02.11.Melissa.Stratton.1080p.mp4",
      title: "Brazzers.Exxtra.25.02.11.Melissa.Stratton.1080p.mp4",
      hoster: "filejoker",
      source: "PornBB HD Videos",
      addedAt: 2_000_000_100_000,
    },
    {
      url: "https://rapidgator.net/file/xyz123/The.Matrix.1999.720p.BluRay.x264-GRP.mkv",
      title: "Matrix Megathread",
      hoster: "rapidgator",
      source: "RlsBB Movies",
      addedAt: 2_000_000_050_000,
    },
    {
      url: "https://filejoker.net/arc789/Packed.Archive.2024.1080p.part1.rar",
      title: "Packed.Archive.2024.1080p.part1.rar",
      hoster: "filejoker",
      source: "RlsBB Movies",
      addedAt: 2_000_000_200_000,
    },
  ];
  writeFileSync(path, JSON.stringify({ v: 1, updatedAt: 2_000_000_200_000, entries }), "utf8");
  return { path, dir, entries };
}

function matrixHttp(): HttpClient & { calls: string[] } {
  return fakeHttp((url) => {
    if (url.includes("apibay.org")) {
      const q = new URL(url).searchParams.get("q") || "";
      if (/brazzers/i.test(q)) {
        return [
          {
            id: "2",
            name: "Brazzers.Exxtra.25.02.11.Melissa.Stratton.1080p.mp4",
            info_hash: "b".repeat(40),
            seeders: "80",
            leechers: "10",
            size: "1500000000",
            category: "507",
            added: "1700000000",
          },
        ];
      }
      return [
        {
          id: "1",
          name: "The.Matrix.1999.1080p.BluRay.x264-GRP",
          info_hash: "a".repeat(40),
          seeders: "500",
          leechers: "20",
          size: "2000000000",
          category: "207",
          added: "1700000000",
        },
      ];
    }
    if (url.includes("cinemeta")) {
      return {
        metas: [
          {
            id: "tt0133093",
            type: "movie",
            name: "The Matrix",
            releaseInfo: "1999",
            poster: "https://poster.example/matrix.jpg",
          },
        ],
      };
    }
    if (url.includes("api.real-debrid.com") && url.includes("instantAvailability")) {
      const hashes = (url.split("/instantAvailability/")[1] || "").split("/").filter(Boolean);
      const out: Record<string, unknown> = {};
      for (const hash of hashes) out[hash] = { rd: [{ 1: { filename: "movie.mkv", filesize: 2000000000 } }] };
      return out;
    }
    return {};
  });
}

const baseTorrentConfig = {
  torrent: {
    apibay: true,
    knaben: false,
    torrentscsv: false,
    bitsearch: false,
    yts: false,
    eztv: false,
    nyaa: false,
    archive: false,
  },
  files: { enabled: true, porndd: false, smg: false },
  filters: { minSizeMB: 0 },
};

test("companion PWA shell, manifest, service worker and assets are served under a strict CSP", async () => {
  const app = buildServer({ http: fakeHttp(() => ({})), logger, envConfig: normalizeConfig({}) });
  try {
    const page = await app.inject({ url: "/app" });
    assert.equal(page.statusCode, 200);
    const html = page.body;
    const csp = String(page.headers["content-security-policy"]);
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self'/);
    assert.match(csp, /style-src 'self'/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.match(csp, /worker-src 'self'/);
    assert.match(csp, /media-src 'self' https: blob:/);
    assert.equal(page.headers["referrer-policy"], "no-referrer");
    assert.match(html, /<link rel="manifest" href="\/app\/manifest\.webmanifest"\/>/);
    assert.match(html, /id="appdata"/);
    assert.match(html, /id="installBtn"/);
    assert.match(html, /data-nav="search"/);
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1] as string);
    assert.ok(assets.some((asset) => asset.startsWith("/assets/app.js")));
    assert.ok(assets.some((asset) => asset.startsWith("/assets/app.css")));
    for (const asset of new Set(assets)) {
      const res = await app.inject({ url: asset });
      assert.equal(res.statusCode, 200, `${asset} should load`);
      assert.ok(res.rawPayload.length > 0);
    }
    const hls = await app.inject({ url: "/assets/hls.min.js" });
    assert.equal(hls.statusCode, 200, "lazy HLS player asset should be bundled");
    assert.match(String(hls.headers["content-type"]), /text\/javascript/);

    const manifest = await app.inject({ url: "/app/manifest.webmanifest" });
    assert.equal(manifest.statusCode, 200);
    assert.match(String(manifest.headers["content-type"]), /application\/manifest\+json/);
    const parsed = manifest.json();
    assert.equal(parsed.start_url, "/app");
    assert.equal(parsed.scope, "/app");
    assert.equal(parsed.display, "standalone");
    assert.ok(parsed.icons.some((icon: { sizes?: string }) => icon.sizes === "192x192"));
    assert.ok(parsed.icons.some((icon: { sizes?: string }) => icon.sizes === "512x512"));
    assert.ok(Array.isArray(parsed.shortcuts) && parsed.shortcuts.length >= 3);

    const sw = await app.inject({ url: "/app/sw.js" });
    assert.equal(sw.statusCode, 200);
    assert.match(String(sw.headers["content-type"]), /text\/javascript/);
    assert.equal(sw.headers["service-worker-allowed"], "/app");
    assert.match(sw.body, /quantum-app-/);
    assert.match(sw.body, /"\/app\/sw\.js"/);

    const redirect = await app.inject({ url: "/abc/app?tab=search" });
    assert.equal(redirect.statusCode, 302);
    assert.equal(redirect.headers.location, "/app/abc?tab=search");
    const hashPage = await app.inject({ url: "/app/abc123" });
    assert.equal(hashPage.statusCode, 200);
    assert.equal(rateGroupFor("GET", "/app/sw.js"), undefined);
    assert.equal(rateGroupFor("GET", "/app/manifest.webmanifest"), undefined);
  } finally {
    await app.close();
  }
});

test("companion PWA player exposes resume persistence and keyboard/TV-remote controls", async () => {
  const app = buildServer({ http: fakeHttp(() => ({})), logger, envConfig: normalizeConfig({}) });
  try {
    const js = await app.inject({ url: "/assets/app.js" });
    assert.equal(js.statusCode, 200);
    const script = js.body;
    assert.match(script, /quantum:app:continue/, "continue-watching store is local");
    assert.match(script, /pendingResume/, "resume handoff picks the matching result");
    assert.match(script, /MediaPlayPause/);
    assert.match(script, /MediaPlay/);
    assert.match(script, /ArrowLeft/);
    assert.match(script, /ArrowRight/);
    assert.match(script, /video\.volume/);
    assert.match(script, /requestFullscreen/);
    // Failure paths must surface a message instead of swallowing errors.
    assert.match(script, /Playback was blocked/);
    assert.match(script, /Playback could not start/);
    assert.match(script, /Fullscreen was blocked/);
    assert.match(script, /This stream cannot seek/);
  } finally {
    await app.close();
  }
});

test("companion bootstrap reports capabilities without leaking keys and validates the config segment", async () => {
  const fixture = indexFixture();
  const previous = process.env.FILE_INDEX_FILE;
  process.env.FILE_INDEX_FILE = fixture.path;
  const fakeRdKey = ["RD", "TEST", "123"].join("-");
  const fakeNzbKey = ["NZB", "TEST", "456"].join("-");
  const fakeCookie = `xfss=${["COOKIE", "TEST", "789"].join("-")}`;
  const cfg = encodeConfig(
    normalizeConfig({
      name: "Living room",
      debrid: { realdebrid: fakeRdKey },
      newznab: [{ name: "nzblife", url: "https://api.nzb.life/api", key: fakeNzbKey }],
      files: {
        enabled: true,
        hosters: { filejoker: { cookie: fakeCookie } },
      },
    }),
  );
  const app = buildServer({
    http: fakeHttp(() => ({})),
    logger,
    envConfig: normalizeConfig({}),
  });
  try {
    const res = await app.inject({ url: `/api/app/bootstrap?cfg=${encodeURIComponent(cfg)}` });
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.headers["referrer-policy"], "no-referrer");
    assert.equal(res.headers["access-control-allow-origin"], undefined);
    const body = res.json();
    assert.equal(body.config.name, "Living room");
    assert.equal(body.config.providers.length, 1);
    assert.equal(body.config.providers[0].id, "realdebrid");
    assert.equal(body.config.providers[0].own, true);
    assert.equal(body.config.providers[0].badge, "RD");
    assert.equal(body.config.indexers.newznab, 1);
    assert.deepEqual(body.config.files.hosters, [{ id: "filejoker", label: "FileJoker" }]);
    assert.ok(body.index.entries >= 4);
    assert.ok(body.index.safe >= 1);
    assert.ok(body.index.hosts.some((host: { id: string }) => host.id === "filejoker"));
    assert.match(body.links.manifestUrl, new RegExp(`${cfg}/manifest\\.json$`));
    assert.match(body.links.installUrl, /^stremio:\/\//);
    assert.ok(Array.isArray(body.languages) && body.languages.length > 10);
    const text = res.body;
    assert.ok(!text.includes(fakeRdKey), "debrid key leaked");
    assert.ok(!text.includes(fakeNzbKey), "indexer key leaked");
    assert.ok(!text.includes(fakeCookie), "host cookie leaked");

    const bad = await app.inject({ url: "/api/app/bootstrap?cfg=not%20valid!" });
    assert.equal(bad.statusCode, 400);
    assert.match(bad.json().error, /Invalid configuration segment/);

    const fakeSealedKey = ["SEALED", "TEST", "999"].join("-");
    const sealed = sealConfig(normalizeConfig({ name: "Sealed profile", debrid: { realdebrid: fakeSealedKey } }));
    const sealedRes = await app.inject({ url: `/api/app/bootstrap?cfg=${sealed}` });
    assert.equal(sealedRes.statusCode, 200);
    assert.equal(sealedRes.json().config.sealed, true);
    assert.equal(sealedRes.json().config.name, "Sealed profile");
    assert.ok(!sealedRes.body.includes(fakeSealedKey), "sealed key leaked");
    const sealedPage = await app.inject({ url: `/app/${sealed}` });
    assert.equal(sealedPage.statusCode, 200);
    assert.ok(!sealedPage.body.includes(fakeSealedKey));
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.FILE_INDEX_FILE;
    else process.env.FILE_INDEX_FILE = previous;
  }
});

test("unified search returns torrent, file-index and locked hoster results with safe defaults", async () => {
  const fixture = indexFixture();
  const previous = process.env.FILE_INDEX_FILE;
  process.env.FILE_INDEX_FILE = fixture.path;
  const http = matrixHttp();
  const cfg = encodeConfig(
    normalizeConfig({
      ...baseTorrentConfig,
      debrid: { realdebrid: "RD-KEY" },
      adult: { web: { enabled: false } },
      files: {
        enabled: true,
        porndd: false,
        smg: false,
        hosters: { filejoker: { cookie: "xfss=session" } },
      },
    }),
  );
  const app = buildServer({ http, logger, envConfig: normalizeConfig({}) });
  try {
    const res = await app.inject({
      url: `/api/app/search?cfg=${encodeURIComponent(cfg)}&q=matrix`,
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.mode, "safe");
    assert.equal(body.query.title, "matrix");
    assert.ok(body.results.length >= 2, "torrent and file-index rows expected");
    const torrent = body.results.find((item: { protocol: string }) => item.protocol === "torrent");
    assert.ok(torrent, "torrent row missing");
    assert.equal(torrent.playable, true);
    assert.deepEqual(torrent.cachedBy, ["realdebrid"]);
    assert.match(torrent.playback.play, /\/p\/q1\./);
    assert.match(torrent.playback.download, /\/d\/q1\./);
    assert.match(torrent.playback.magnet, /^magnet:/);
    assert.equal(torrent.quality, "1080p");
    assert.equal(torrent.seeders, 500);
    assert.ok(torrent.poster, "mainstream release gets a poster route");

    const filejoker = body.results.find(
      (item: { indexed: boolean; hoster?: string }) => item.indexed && item.hoster === "filejoker",
    );
    assert.ok(filejoker, "filejoker row missing");
    assert.equal(filejoker.hostLogin, true);
    assert.equal(filejoker.playable, true);
    assert.match(filejoker.poster, /\/files\/preview\//);
    assert.ok(!body.results.some((item: { title: string }) => /Packed\.Archive/.test(item.title)), "archive leaked");

    const rapid = body.results.find((item: { hoster?: string }) => item.hoster === "rapidgator");
    assert.ok(rapid, "rapidgator mirror missing");
    assert.equal(rapid.locked, false, "the user's RD unlocks Rapidgator");
    assert.equal(rapid.playable, true);

    // Filters narrow the same pool without another live fan-out.
    const onlyTorrent = await app.inject({
      url: `/api/app/search?cfg=${encodeURIComponent(cfg)}&q=matrix&protocol=torrent&quality=1080p`,
    });
    assert.equal(onlyTorrent.statusCode, 200);
    assert.ok(onlyTorrent.json().results.every((item: { protocol: string }) => item.protocol === "torrent"));

    const sorted = await app.inject({
      url: `/api/app/search?cfg=${encodeURIComponent(cfg)}&q=matrix&sort=seeders&limit=1`,
    });
    const sortedBody = sorted.json();
    assert.equal(sortedBody.results.length, 1);
    assert.equal(sortedBody.results[0].protocol, "torrent");
    assert.equal(sortedBody.hasMore, true);

    const quick = await app.inject({
      url: `/api/app/search?cfg=${encodeURIComponent(cfg)}&q=matrix&indexOnly=1`,
    });
    assert.equal(quick.statusCode, 200);
    assert.equal(quick.json().indexOnly, true);
    assert.ok(quick.json().results.every((item: { indexed: boolean }) => item.indexed));

    // The second identical request is answered from the short-TTL search cache.
    const again = await app.inject({ url: `/api/app/search?cfg=${encodeURIComponent(cfg)}&q=matrix` });
    assert.equal(again.statusCode, 200);
    assert.equal(again.headers["x-quantum-cache"], "hit");

    // Adult rows stay out of safe mode even when the query matches them.
    const safeAdult = await app.inject({
      url: `/api/app/search?cfg=${encodeURIComponent(cfg)}&q=brazzers`,
    });
    assert.equal(safeAdult.statusCode, 200);
    assert.ok(safeAdult.json().results.every((item: { adult: boolean }) => !item.adult));
    const adult = await app.inject({
      url: `/api/app/search?cfg=${encodeURIComponent(cfg)}&q=brazzers&nsfw=1`,
    });
    assert.equal(adult.statusCode, 200);
    const adultBody = adult.json();
    assert.equal(adultBody.mode, "adult");
    assert.ok(
      adultBody.results.some((item: { adult: boolean }) => item.adult),
      "adult row missing in 18+ mode",
    );
    assert.ok(adultBody.query.adult === true);
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.FILE_INDEX_FILE;
    else process.env.FILE_INDEX_FILE = previous;
  }
});

test("locked hosters expose a host page and an alternative filename query", async () => {
  const fixture = indexFixture();
  const previous = process.env.FILE_INDEX_FILE;
  process.env.FILE_INDEX_FILE = fixture.path;
  const cfg = encodeConfig(normalizeConfig({ ...baseTorrentConfig }));
  const app = buildServer({ http: matrixHttp(), logger, envConfig: normalizeConfig({}) });
  try {
    const res = await app.inject({
      url: `/api/app/search?cfg=${encodeURIComponent(cfg)}&q=matrix&indexOnly=1`,
    });
    assert.equal(res.statusCode, 200);
    const rapid = res.json().results.find((item: { hoster?: string }) => item.hoster === "rapidgator");
    assert.ok(rapid, "locked rapidgator row missing");
    assert.equal(rapid.locked, true);
    assert.equal(rapid.playable, false);
    assert.equal(rapid.requiresAccount, true);
    assert.equal(rapid.playback.play, undefined);
    assert.match(rapid.playback.pageUrl, /^https:\/\/rapidgator\.net\/file\//);
    assert.match(rapid.playback.retryQuery, /Matrix/i);
    assert.match(rapid.reason, /Rapidgator/);
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.FILE_INDEX_FILE;
    else process.env.FILE_INDEX_FILE = previous;
  }
});

test("K2S companion search returns one card per release and filters Generic spam", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quantum-k2s-companion-"));
  const path = join(dir, "index.json");
  const now = Date.now();
  const spamTitle = "Porn Video Teen MILF Hardcore Solo - Newly Released 1080p 4k";
  writeFileSync(
    path,
    JSON.stringify({
      v: 1,
      updatedAt: now,
      entries: [
        ...Array.from({ length: 4 }, (_, i) => ({
          url: `https://k2s.cc/file/comp${String(i).padStart(8, "0")}`,
          title: spamTitle,
          hoster: "keep2share",
          source: "PornBB HD Videos",
          addedAt: now - i,
        })),
        {
          url: "https://k2s.cc/file/comp-real-1/Mature.MILF.Teen.1080p.mp4",
          title: "Mature MILF Teen Hot Moms Action 4K 1080p",
          hoster: "keep2share",
          source: "PornBB HD Videos",
          addedAt: now - 10,
        },
      ],
    }),
    "utf8",
  );
  const previous = process.env.FILE_INDEX_FILE;
  process.env.FILE_INDEX_FILE = path;
  const app = buildServer({ http: matrixHttp(), logger, envConfig: normalizeConfig({}) });
  try {
    const res = await app.inject({
      url: "/api/app/search?indexOnly=1&nsfw=1&hoster=keep2share&limit=20&q=mature+milf+1080p",
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.results.length, 1);
    assert.match(body.results[0].title, /^Mature MILF/);
    const dupes = await app.inject({
      url: "/api/app/search?indexOnly=1&nsfw=1&hoster=keep2share&limit=20&q=porn+video",
    });
    assert.equal(dupes.statusCode, 200);
    assert.equal(dupes.json().results.length, 1, "duplicate K2S titles collapse to one card");
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.FILE_INDEX_FILE;
    else process.env.FILE_INDEX_FILE = previous;
  }
});

test("empty-query search browses the index newest-first and respects mode and hoster", async () => {
  const fixture = indexFixture();
  const previous = process.env.FILE_INDEX_FILE;
  process.env.FILE_INDEX_FILE = fixture.path;
  const app = buildServer({ http: matrixHttp(), logger, envConfig: normalizeConfig({}) });
  try {
    const safe = await app.inject({ url: "/api/app/search?indexOnly=1&limit=10" });
    assert.equal(safe.statusCode, 200);
    const safeBody = safe.json();
    assert.equal(safeBody.browse, true);
    assert.ok(safeBody.results.length >= 2);
    assert.ok(safeBody.results.every((item: { adult: boolean }) => !item.adult));
    assert.ok(!safeBody.results.some((item: { title: string }) => /Brazzers/.test(item.title)));
    assert.ok(!safeBody.results.some((item: { title: string }) => /Packed\.Archive/.test(item.title)));
    const added = safeBody.results.map((item: { addedAt: number }) => item.addedAt);
    assert.deepEqual(
      added,
      [...added].sort((a: number, b: number) => b - a),
    );

    const filtered = await app.inject({ url: "/api/app/search?indexOnly=1&limit=10&hoster=rapidgator" });
    assert.equal(filtered.statusCode, 200);
    assert.ok(filtered.json().results.every((item: { hoster: string }) => item.hoster === "rapidgator"));

    const adult = await app.inject({ url: "/api/app/search?indexOnly=1&limit=10&nsfw=1" });
    assert.equal(adult.statusCode, 200);
    const adultBody = adult.json();
    assert.equal(adultBody.mode, "adult");
    assert.ok(adultBody.results.some((item: { title: string }) => /Brazzers/.test(item.title)));
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.FILE_INDEX_FILE;
    else process.env.FILE_INDEX_FILE = previous;
  }
});

test("all-types companion search calls a universal source only once", async () => {
  const http = matrixHttp();
  const cfg = encodeConfig(normalizeConfig({ ...baseTorrentConfig, debrid: { realdebrid: "RD" } }));
  const app = buildServer({ http, logger, envConfig: normalizeConfig({}) });
  try {
    const res = await app.inject({
      url: `/api/app/search?cfg=${encodeURIComponent(cfg)}&q=Matrix%20exclusive&type=all`,
    });
    assert.equal(res.statusCode, 200);
    const apibayCalls = http.calls.filter((url) => url.includes("apibay.org"));
    assert.equal(apibayCalls.length, 1);
  } finally {
    await app.close();
  }
});

test("home rows proxy posters and only add adult file rows in 18+ mode", async () => {
  const fixture = indexFixture();
  const previous = process.env.FILE_INDEX_FILE;
  process.env.FILE_INDEX_FILE = fixture.path;
  const http = matrixHttp();
  const app = buildServer({ http, logger, envConfig: normalizeConfig({ anime: { enabled: false } }) });
  try {
    const res = await app.inject({ url: "/api/app/home" });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(body.rows.length >= 2);
    const movies = body.rows.find((row: { id: string }) => row.id === "quantum-movies-discover");
    assert.ok(movies, "trending movies row missing");
    assert.equal(movies.items[0].name, "The Matrix");
    assert.match(movies.items[0].poster, /\/img\/q1\./);
    const files = body.rows.find((row: { id: string }) => row.id === "new-files");
    assert.ok(files, "new files row missing");
    assert.ok(files.items.every((item: { adult?: boolean }) => !item.adult));
    assert.ok(!body.rows.some((row: { id: string }) => row.id === "new-adult-files"));

    const adult = await app.inject({ url: "/api/app/home?nsfw=1" });
    assert.equal(adult.statusCode, 200);
    const adultRows = adult.json().rows;
    const adultFiles = adultRows.find((row: { id: string }) => row.id === "new-adult-files");
    assert.ok(adultFiles, "adult file row missing in 18+ mode");
    assert.ok(adultFiles.items.every((item: { adult?: boolean }) => item.adult));

    const again = await app.inject({ url: "/api/app/home" });
    assert.equal(again.headers["x-quantum-cache"], "hit");
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.FILE_INDEX_FILE;
    else process.env.FILE_INDEX_FILE = previous;
  }
});

test("home file rows classify episode files as series and carry one release label", async () => {
  const dir = mkdtempSync(join(tmpdir(), "quantum-home-types-"));
  const path = join(dir, "index.json");
  const now = Date.now();
  writeFileSync(
    path,
    JSON.stringify({
      v: 1,
      updatedAt: now,
      entries: [
        {
          url: "https://filejoker.net/episode001/Show.Name.S01E02.1080p.WEB-DL.mkv",
          title: "Show.Name.S01E02.1080p.WEB-DL.mkv",
          hoster: "filejoker",
          source: "RlsBB TV",
          addedAt: now,
        },
        {
          url: "https://filejoker.net/movie0001/Film.Name.2024.1080p.BluRay.mkv",
          title: "Film.Name.2024.1080p.BluRay.mkv",
          hoster: "filejoker",
          source: "RlsBB Movies",
          addedAt: now - 1,
        },
      ],
    }),
    "utf8",
  );
  const previous = process.env.FILE_INDEX_FILE;
  process.env.FILE_INDEX_FILE = path;
  const app = buildServer({
    http: fakeHttp(() => ({})),
    logger,
    envConfig: normalizeConfig({ anime: { enabled: false } }),
  });
  try {
    const res = await app.inject({ url: "/api/app/home" });
    assert.equal(res.statusCode, 200);
    const row = res.json().rows.find((entry: { id: string }) => entry.id === "new-files");
    assert.ok(row, "new files row missing");
    const episode = row.items.find((item: { name: string }) => item.name.includes("Show.Name"));
    const film = row.items.find((item: { name: string }) => item.name.includes("Film.Name"));
    assert.equal(episode?.type, "series");
    assert.equal(film?.type, "movie");
    assert.equal(film?.year, "2024");
    assert.equal(film?.releaseInfo, "1080p");
    const js = await app.inject({ url: "/assets/app.js" });
    assert.match(js.body, /releaseInfo.*!==.*item\.year/, "home cards suppress duplicate year · year labels");
  } finally {
    await app.close();
    if (previous === undefined) delete process.env.FILE_INDEX_FILE;
    else process.env.FILE_INDEX_FILE = previous;
  }
});

test("PWA poster fallbacks stay behind loaded images and adult badges", async () => {
  const app = buildServer({
    http: fakeHttp(() => ({})),
    logger,
    envConfig: normalizeConfig({ anime: { enabled: false } }),
  });
  try {
    const css = await app.inject({ url: "/assets/app.css" });
    assert.equal(css.statusCode, 200);
    assert.match(css.body, /\.media-poster img \{[^}]*z-index: 1/);
    assert.match(css.body, /\.poster-wrap \.result-poster-img \{[^}]*z-index: 1/);
    assert.match(css.body, /\.media-poster \.poster-fallback \{[^}]*z-index: 0/);
    assert.match(css.body, /\.blur-badge \{[^}]*z-index: 2/);
  } finally {
    await app.close();
  }
});

test("FileJoker browser cookie counts as a host login", () => {
  const config = normalizeConfig({ files: { hosters: { filejoker: { cookie: "xfss=abc" } } } });
  assert.equal(hosterHasLogin("filejoker", config), true);
  assert.equal(hosterHasLogin("filejoker", normalizeConfig({})), false);
});
