import { timingSafeEqual } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import {
  ConfigError,
  configFromEnv,
  decodeConfig,
  effectiveConfig,
  removeServerCredentials,
  resolvePlayback,
  shareServerKeysFromEnv,
  withoutCredentials,
} from "../core/config.js";
import { createHttp, type HttpClient } from "../core/http.js";
import { createLogger } from "../core/logger.js";
import type { Candidate, Config, Logger, MediaType } from "../core/types.js";
import { buildManifest } from "../addon/manifest.js";
import { handleCatalog, type CatalogExtra } from "../addon/catalog.js";
import { handleMeta } from "../addon/meta.js";
import { handleStream, type PlayToken } from "../addon/stream.js";
import { handleSubtitles } from "../addon/subtitles.js";
import { resolveCandidate } from "../pipeline/resolve.js";
import { open, seal } from "../core/tokens.js";
import { fetchProxiedImage, imageSourceFromToken } from "../core/images.js";
import { handleProxy, proxyUrl } from "./proxy.js";
import {
  adultConfirmPage,
  configurePage,
  errorPage,
  filesPage,
  landingPage,
  privacyPage,
  type FileResultView,
} from "./pages.js";
import {
  type ContentMode,
  entriesForMode,
  isSafeCandidate,
  MODE_COOKIE,
  modeFromCookie,
} from "../sources/files/safety.js";
import { ASSETS } from "./assets.js";
import { PAGE_CSP } from "./ui/layout.js";
import { searchFiles } from "../sources/files/index.js";
import {
  browseFileIndex,
  fileIndexOverview,
  fileIndexPath,
  loadFileIndex,
  searchFileIndex,
  type FileIndexState,
} from "../sources/files/index-store.js";
import { hasIndexSources, refreshFileIndex } from "../sources/files/indexer.js";
import { selectPresets } from "../sources/files/presets.js";
import { hosterIdForUrl, hosterLabel, resolveHoster } from "../sources/hosters/index.js";
import { formatBytes } from "../core/util.js";
import { parseReleaseName } from "../core/title.js";

export interface ServerOptions {
  http?: HttpClient;
  logger?: Logger;
  envConfig?: Config;
  /** Let every user of this instance use the operator's credentials. Default: SHARE_SERVER_KEYS. */
  shareServerKeys?: boolean;
  trustProxy?: boolean;
  /** Refresh the local hoster index on a timer (production entry point). */
  scheduleIndexRefresh?: boolean;
}

function requestBaseUrl(config: Config, req: FastifyRequest): string {
  if (config.publicUrl) return config.publicUrl.replace(/\/+$/, "");
  const forwardedProto = req.headers["x-forwarded-proto"];
  const forwardedHost = req.headers["x-forwarded-host"];
  const proto =
    (typeof forwardedProto === "string" ? forwardedProto.split(",")[0]?.trim() : undefined) ?? (req.protocol || "http");
  const host =
    (typeof forwardedHost === "string" ? forwardedHost.split(",")[0]?.trim() : undefined) ??
    req.headers.host ??
    "localhost";
  return `${proto}://${host}`;
}

function configParam(req: FastifyRequest): string | undefined {
  return (req.params as { cfg?: string }).cfg;
}

function resolveConfig(encoded: string | undefined, env: Config): Config {
  if (!encoded || encoded === "default") return env;
  const user = decodeConfig(encoded);
  return effectiveConfig(user, env);
}

function parseExtra(req: FastifyRequest): CatalogExtra {
  const raw = (req.params as { extra?: string }).extra ?? "";
  const params = new URLSearchParams(raw);
  const query = req.query as Record<string, string | undefined>;
  const search = params.get("search") ?? query.search ?? undefined;
  const genre = params.get("genre") ?? query.genre ?? undefined;
  const skipRaw = params.get("skip") ?? query.skip;
  const skip = skipRaw !== undefined ? Number(skipRaw) : undefined;
  return {
    ...(search ? { search } : {}),
    ...(genre ? { genre } : {}),
    ...(skip !== undefined && Number.isFinite(skip) ? { skip: Math.max(0, Math.round(skip)) } : {}),
  };
}

function asMediaType(value: string): MediaType | undefined {
  return value === "movie" || value === "series" ? value : undefined;
}

function sendJson(reply: FastifyReply, body: unknown): void {
  reply.header("access-control-allow-origin", "*").header("cache-control", "no-store").send(body);
}

function sendHtml(reply: FastifyReply, body: string): FastifyReply {
  return reply
    .header("content-type", "text/html; charset=utf-8")
    .header("content-security-policy", PAGE_CSP)
    .header("x-content-type-options", "nosniff")
    .header("x-frame-options", "DENY")
    .header("referrer-policy", reply.getHeader("referrer-policy") ?? "strict-origin-when-cross-origin")
    .send(body);
}

function wantsHtml(req: FastifyRequest): boolean {
  const accept = req.headers.accept ?? "";
  return accept.includes("text/html") && !req.url.endsWith(".json") && !req.url.startsWith("/api/");
}

export function buildServer(opts: ServerOptions = {}): FastifyInstance {
  const logger = opts.logger ?? createLogger({ module: "server" });
  const http = opts.http ?? createHttp();
  const envConfig = opts.envConfig ?? configFromEnv();
  // Operator credentials stay server-side unless sharing is switched on explicitly: user-facing
  // routes resolve against this credential-free view, so every user brings their own keys.
  const shareKeys = opts.shareServerKeys ?? shareServerKeysFromEnv();
  const publicConfig = shareKeys ? envConfig : withoutCredentials(envConfig);
  const app = Fastify({
    logger: false,
    trustProxy: opts.trustProxy ?? true,
    routerOptions: { maxParamLength: 20_000 },
  });
  // Small HTML forms (the 18+ toggle) post urlencoded bodies; parse them without a plugin.
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string", bodyLimit: 4096 },
    (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(String(body))));
    },
  );

  const indexFile = fileIndexPath();
  const presets = selectPresets(process.env.FILE_INDEX_PRESETS);
  let indexState: FileIndexState | undefined;
  let indexLoadedAt = 0;
  let indexTimer: ReturnType<typeof setInterval> | undefined;
  let initialRefresh: ReturnType<typeof setTimeout> | undefined;
  // Re-read periodically so an index built by `npm run index:files` in another
  // process shows up without restarting the server.
  const getIndex = async (): Promise<FileIndexState> => {
    if (indexState && Date.now() - indexLoadedAt < 30_000) return indexState;
    indexState = await loadFileIndex(indexFile);
    indexLoadedAt = Date.now();
    return indexState;
  };

  app.addHook("onClose", async () => {
    if (indexTimer) clearInterval(indexTimer);
    if (initialRefresh) clearTimeout(initialRefresh);
  });

  app.get("/health", async (_req, reply) => {
    sendJson(reply, {
      ok: true,
      serverKeysShared: shareKeys,
      // Only what users of this instance actually get; unshared credentials are not advertised.
      providers: Object.keys(publicConfig.debrid),
      newznab: publicConfig.newznab?.length ?? 0,
      prowlarr: Boolean(publicConfig.prowlarr),
      adult: {
        tpdb: Boolean(publicConfig.adult?.tpdb),
        stashdb: Boolean(publicConfig.adult?.stashdb?.key),
      },
      files: {
        porndd: publicConfig.files?.porndd !== false,
        smg: publicConfig.files?.smg !== false,
        feeds: publicConfig.files?.feeds?.length ?? 0,
        hosters: Object.keys(publicConfig.files?.hosters ?? {}),
      },
    });
  });

  app.get("/assets/:name", async (req, reply) => {
    const name = (req.params as { name?: string }).name ?? "";
    const asset = ASSETS.get(name);
    if (!asset) return reply.code(404).type("text/plain; charset=utf-8").send("Not found");
    const versioned = typeof (req.query as { v?: string }).v === "string";
    return reply
      .header("content-type", asset.type)
      .header("x-content-type-options", "nosniff")
      .header("cache-control", versioned ? "public, max-age=31536000, immutable" : "public, max-age=86400")
      .header("etag", `"${asset.hash}"`)
      .send(asset.body);
  });

  app.get("/favicon.ico", async (_req, reply) => reply.redirect("/assets/icon.png", 301));

  app.get("/sitemap.xml", async (req, reply) => {
    const base = requestBaseUrl(envConfig, req);
    const urls = [`${base}/`, `${base}/configure`, `${base}/privacy`];
    const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
      .map((url) => `  <url><loc>${url}</loc></url>`)
      .join("\n")}\n</urlset>\n`;
    reply
      .header("content-type", "application/xml; charset=utf-8")
      .header("cache-control", "public, max-age=3600")
      .send(body);
  });

  app.get("/robots.txt", async (req, reply) => {
    const base = requestBaseUrl(envConfig, req);
    const body = [
      "User-agent: *",
      "Disallow: /api/",
      "Disallow: /files",
      "Disallow: /l/",
      "Disallow: /p/",
      "Disallow: /d/",
      "Disallow: /x/",
      "Disallow: /img/",
      "Disallow: /manifest.json",
      "",
      `Sitemap: ${base}/sitemap.xml`,
      "",
    ].join("\n");
    return reply
      .header("content-type", "text/plain; charset=utf-8")
      .header("cache-control", "public, max-age=86400")
      .send(body);
  });

  app.get("/img/:token", async (req, reply) => {
    const source = imageSourceFromToken((req.params as { token?: string }).token ?? "");
    if (!source) return reply.code(400).send("Invalid image");
    const image = await fetchProxiedImage(source, {
      http,
      logger: logger.child({ route: "img" }),
    });
    if (!image) return reply.code(404).send("Image unavailable");
    return reply
      .header("content-type", image.type)
      .header("cache-control", "public, max-age=86400, stale-while-revalidate=604800")
      .send(image.data);
  });

  app.get("/", async (req, reply) => {
    const base = requestBaseUrl(envConfig, req);
    const state = await getIndex();
    sendHtml(reply, landingPage(publicConfig, base, { indexed: state.entries.length }));
  });

  const configureHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const base = requestBaseUrl(envConfig, req);
    const state = await getIndex();
    const cfg = configParam(req);
    let user: Config | undefined;
    let error: string | undefined;
    if (cfg && cfg !== "default") {
      try {
        // Prefill from the visitor's own config only; server keys are never rendered.
        user = decodeConfig(cfg);
      } catch (err) {
        error = err instanceof ConfigError ? `${err.message}.` : "That addon link could not be read.";
      }
    }
    if (user) reply.header("cache-control", "no-store").header("referrer-policy", "no-referrer");
    sendHtml(
      reply,
      configurePage(publicConfig, base, {
        indexed: state.entries.length,
        updatedAt: state.updatedAt,
        ...(user ? { user } : {}),
        ...(error ? { error } : {}),
      }),
    );
  };
  app.get("/configure", configureHandler);
  app.get("/privacy", async (req, reply) => {
    sendHtml(reply, privacyPage(requestBaseUrl(envConfig, req)));
  });
  app.get("/:cfg/configure", configureHandler);

  const manifestHandler = (cfg: string | undefined) => async (req: FastifyRequest, reply: FastifyReply) => {
    const config = resolveConfig(cfg, publicConfig);
    const base = requestBaseUrl(config, req);
    sendJson(reply, buildManifest(base, config, config.name));
  };

  app.get("/manifest.json", manifestHandler(undefined));
  app.get("/:cfg/manifest.json", async (req, reply) => {
    const cfg = configParam(req);
    return manifestHandler(cfg)(req, reply);
  });

  const catalogHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const params = req.params as { cfg?: string; type?: string; id?: string };
    const type = asMediaType(params.type ?? "");
    if (!type) return reply.code(400).send({ err: "bad type" });
    const config = resolveConfig(params.cfg, publicConfig);
    const base = requestBaseUrl(config, req);
    try {
      const result = await handleCatalog(config, type, params.id ?? "", parseExtra(req), {
        http,
        logger: logger.child({ route: "catalog", id: params.id }),
        baseUrl: base,
        clientIp: req.ip,
      });
      sendJson(reply, result);
    } catch (error) {
      logger.warn({ err: String(error), id: params.id }, "catalog failed");
      sendJson(reply, { metas: [] });
    }
  };

  app.get("/:cfg/catalog/:type/:id.json", catalogHandler);
  app.get("/:cfg/catalog/:type/:id/:extra.json", catalogHandler);
  app.get("/catalog/:type/:id.json", catalogHandler);
  app.get("/catalog/:type/:id/:extra.json", catalogHandler);

  const metaHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const params = req.params as { cfg?: string; type?: string; id?: string };
    const type = asMediaType(params.type ?? "");
    if (!type) return reply.code(400).send({ err: "bad type" });
    const config = resolveConfig(params.cfg, publicConfig);
    const base = requestBaseUrl(config, req);
    try {
      const result = await handleMeta(config, type, params.id ?? "", {
        http,
        logger: logger.child({ route: "meta", id: params.id }),
        baseUrl: base,
      });
      sendJson(reply, result);
    } catch (error) {
      logger.warn({ err: String(error), id: params.id }, "meta failed");
      sendJson(reply, {});
    }
  };

  app.get("/:cfg/meta/:type/:id.json", metaHandler);
  app.get("/meta/:type/:id.json", metaHandler);

  const streamHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const params = req.params as { cfg?: string; type?: string; id?: string };
    const type = asMediaType(params.type ?? "");
    if (!type) return reply.code(400).send({ err: "bad type" });
    const config = resolveConfig(params.cfg, publicConfig);
    const base = requestBaseUrl(config, req);
    try {
      const result = await handleStream(config, type, params.id ?? "", {
        http,
        logger: logger.child({ route: "stream", id: params.id }),
        baseUrl: base,
        clientIp: req.ip,
      });
      sendJson(reply, result);
    } catch (error) {
      logger.warn({ err: String(error), id: params.id }, "stream failed");
      sendJson(reply, { streams: [] });
    }
  };

  app.get("/:cfg/stream/:type/:id.json", streamHandler);
  app.get("/stream/:type/:id.json", streamHandler);

  const subtitlesHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const params = req.params as { cfg?: string; type?: string; id?: string };
    const type = asMediaType(params.type ?? "");
    if (!type) return reply.code(400).send({ err: "bad type" });
    const config = resolveConfig(params.cfg, publicConfig);
    if (config.subtitles === false) return sendJson(reply, { subtitles: [] });
    const result = await handleSubtitles(http, type, params.id ?? "");
    sendJson(reply, result);
  };

  app.get("/:cfg/subtitles/:type/:id.json", subtitlesHandler);
  app.get("/subtitles/:type/:id.json", subtitlesHandler);

  const playHandler = (mode: "s" | "d") => async (req: FastifyRequest, reply: FastifyReply) => {
    const token = (req.params as { token?: string }).token;
    if (!token) return reply.code(400).send("Missing token");
    let payload: PlayToken;
    try {
      payload = open<PlayToken>(token);
    } catch {
      return reply.code(400).send("Invalid or expired token");
    }
    if (!payload.c || !payload.k || !payload.q) return reply.code(400).send("Malformed token");
    // Tokens minted while server keys were shared must not keep using them.
    const config = shareKeys ? payload.c : removeServerCredentials(payload.c, envConfig);
    const base = requestBaseUrl(config, req);
    try {
      const resolved = await resolveCandidate(config, payload.k, payload.q, {
        http,
        logger: logger.child({ route: "play", id: payload.k.title.slice(0, 60) }),
        baseUrl: base,
        clientIp: req.ip,
      });
      const proxyMode = resolvePlayback(config).proxy;
      const forceProxy = mode === "d" || payload.k.protocol === "web" || proxyMode === "always";
      if (forceProxy) {
        const target = proxyUrl(
          base,
          resolved.url,
          resolved.headers,
          mode === "d" ? (resolved.filename ?? payload.k.title) : undefined,
        );
        return reply.redirect(target);
      }
      return reply.redirect(resolved.url);
    } catch (error) {
      logger.warn(
        { err: error instanceof Error ? error.message : String(error), id: payload.k.title.slice(0, 80) },
        "play failed",
      );
      reply.code(502).header("content-type", "text/plain; charset=utf-8");
      return reply.send(
        `Quantum could not resolve this stream.\n\n${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };

  app.get("/p/:token", playHandler("s"));
  app.get("/d/:token", playHandler("d"));

  app.get("/x/:token", async (req, reply) => {
    const payload = (() => {
      try {
        return open<PlayToken>((req.params as { token?: string }).token ?? "");
      } catch {
        return undefined;
      }
    })();
    const base = payload?.c ? requestBaseUrl(payload.c, req) : requestBaseUrl(envConfig, req);
    await handleProxy(req, reply, { http, logger, baseUrl: base });
  });

  const entryToView = (
    base: string,
    entry: { url: string; title: string; hoster: string; source?: string },
  ): FileResultView => ({
    title: entry.title,
    hoster: entry.hoster,
    hosterLabel: hosterLabel(entry.hoster),
    // The first contributing source ("RlsBB TV", "SCNLOG Movies"); dork labels read as "Search".
    source:
      (entry.source ?? "")
        .split(",")[0]
        ?.trim()
        .replace(/^Dork:.*$/, "Search") || "Index",
    ...(parseReleaseName(entry.title).quality ? { quality: parseReleaseName(entry.title).quality } : {}),
    pageUrl: entry.url,
    playUrl: `${base}/l/${seal({ u: entry.url, h: entry.hoster })}`,
  });

  const filesPageHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const base = requestBaseUrl(envConfig, req);
    const mode = modeFromCookie(req.headers.cookie);
    const adult = mode === "adult";
    const q = String((req.query as { q?: string }).q ?? "")
      .trim()
      .slice(0, 200);
    let hosterFilter = String((req.query as { h?: string }).h ?? "")
      .trim()
      .toLowerCase();
    if (!adult && hosterFilter === "porndd") hosterFilter = "";
    const sort =
      String((req.query as { sort?: string }).sort ?? "").toLowerCase() === "newest" ? "newest" : "relevance";
    // 18+ mode searches deeper: adult forums and tubes are queried and more results are kept.
    const limit = adult ? 120 : 60;
    const ctx = { http, logger: logger.child({ route: "files" }), baseUrl: base };
    let candidates: Candidate[] = [];
    try {
      candidates = q ? await searchFiles(publicConfig, { type: "movie", title: q, adult }, ctx, limit) : [];
    } catch (error) {
      logger.warn({ err: String(error) }, "file search failed");
    }
    const filtered = candidates.filter((candidate) => {
      if (!adult && !isSafeCandidate(candidate)) return false;
      const hoster = candidate.hoster ?? hosterIdForUrl(candidate.webUrl ?? "");
      if (hosterFilter) return hoster === hosterFilter;
      // Default view is file-host links; direct video sources are a chip away.
      return hoster !== "porndd";
    });
    const live: FileResultView[] = filtered
      .filter((candidate) => Boolean(candidate.webUrl))
      .map((candidate) => {
        const webUrl = candidate.webUrl as string;
        const hoster = candidate.hoster ?? hosterIdForUrl(webUrl) ?? "generic";
        return {
          title: candidate.title,
          hoster,
          hosterLabel: hosterLabel(hoster),
          source: candidate.sourceLabel,
          ...(parseReleaseName(candidate.title).quality ? { quality: parseReleaseName(candidate.title).quality } : {}),
          ...(candidate.size ? { size: formatBytes(candidate.size) } : {}),
          ...(candidate.description ? { description: candidate.description } : {}),
          ...(candidate.direct ? {} : { pageUrl: webUrl }),
          playUrl: `${base}/l/${seal({ u: webUrl, ...(candidate.direct ? {} : { h: hoster }) })}`,
        } satisfies FileResultView;
      });

    const state = await getIndex();
    const searchOpts = { limit, ...(hosterFilter ? { hoster: hosterFilter } : {}) };
    const visible = entriesForMode(state.entries, mode);
    const page = Math.max(1, Number((req.query as { p?: string }).p ?? 1) || 1);
    const browse = q
      ? undefined
      : browseFileIndex(visible, { ...(hosterFilter ? { hoster: hosterFilter } : {}), page });
    const indexedEntries = q ? searchFileIndex(visible, q, searchOpts) : (browse?.entries ?? []);
    // Tell safe-mode visitors that more exists, without showing any of it.
    const hidden =
      q && !adult ? Math.max(0, searchFileIndex(state.entries, q, searchOpts).length - indexedEntries.length) : 0;
    if (sort === "newest") indexedEntries.sort((a, b) => b.addedAt - a.addedAt);
    const indexed = indexedEntries.map((entry) => entryToView(base, entry));
    const seen = new Set(live.map((view) => view.pageUrl).filter(Boolean));
    const results = [...indexed.filter((view) => !seen.has(view.pageUrl)), ...live].slice(0, adult ? 150 : 80);

    reply.header("x-robots-tag", "noindex, nofollow").header("cache-control", "private, no-store");
    sendHtml(
      reply,
      filesPage(base, q, results, {
        hoster: hosterFilter,
        sort,
        mode,
        hidden,
        ...(browse ? { browse: { page: browse.page, hasMore: browse.hasMore } } : {}),
        overview: {
          ...fileIndexOverview(visible),
          refreshHours: envConfig.files?.index?.refreshHours ?? 6,
          all: state.entries.length,
        },
        index: { total: state.entries.length, updatedAt: state.updatedAt },
      }),
    );
  };
  app.get("/files", filesPageHandler);

  // Only same-site relative paths under /files may be used as a post-toggle destination.
  const safeNext = (raw: unknown): string => {
    const value = typeof raw === "string" ? raw : "";
    return /^\/files(?:[/?#]|$)/.test(value) && !value.startsWith("//") && !/[\\\r\n]/.test(value) ? value : "/files";
  };

  app.get("/files/adult", async (req, reply) => {
    const base = requestBaseUrl(envConfig, req);
    reply.header("x-robots-tag", "noindex, nofollow").header("cache-control", "private, no-store");
    sendHtml(reply, adultConfirmPage(base, safeNext((req.query as { next?: string }).next)));
  });

  app.post("/files/mode", async (req, reply) => {
    const base = requestBaseUrl(envConfig, req);
    // Same-origin only: a cross-site form must not be able to switch a visitor into 18+ mode.
    // Browsers send Sec-Fetch-Site on every request; prefer it, because a strict Referrer-Policy
    // (our proxy sends no-referrer) makes Chrome send "Origin: null" on same-origin form posts.
    const site = req.headers["sec-fetch-site"];
    const origin = req.headers.origin;
    const sameSite =
      typeof site === "string" ? site === "same-origin" : typeof origin !== "string" || origin === new URL(base).origin;
    if (!sameSite) {
      return reply.code(403).send({ error: "Cross-site request refused" });
    }
    const body = (req.body ?? {}) as Record<string, string | undefined>;
    const mode: ContentMode = body.mode === "adult" && body.confirm === "yes" ? "adult" : "safe";
    const secure = base.startsWith("https://") ? "; Secure" : "";
    const cookie =
      mode === "adult"
        ? `${MODE_COOKIE}=adult; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`
        : `${MODE_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
    return reply.header("set-cookie", cookie).header("cache-control", "no-store").redirect(safeNext(body.next), 303);
  });

  const filesApiHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const base = requestBaseUrl(envConfig, req);
    const q = String((req.query as { q?: string }).q ?? "")
      .trim()
      .slice(0, 200);
    const limitRaw = Number((req.query as { limit?: string }).limit ?? 30);
    const limit = Number.isFinite(limitRaw) ? Math.min(60, Math.max(1, Math.round(limitRaw))) : 30;
    const hosterFilter = String((req.query as { h?: string }).h ?? "")
      .trim()
      .toLowerCase();
    const sort =
      String((req.query as { sort?: string }).sort ?? "").toLowerCase() === "newest" ? "newest" : "relevance";
    const nsfw = String((req.query as { nsfw?: string }).nsfw ?? "").toLowerCase();
    const mode: ContentMode =
      nsfw === "1" || nsfw === "true"
        ? "adult"
        : nsfw === "0" || nsfw === "false"
          ? "safe"
          : modeFromCookie(req.headers.cookie);
    const adult = mode === "adult";
    const ctx = { http, logger: logger.child({ route: "api-files" }), baseUrl: base };
    try {
      const found = q ? await searchFiles(publicConfig, { type: "movie", title: q, adult }, ctx, limit) : [];
      const candidates = found.filter((candidate) => {
        if (!adult && !isSafeCandidate(candidate)) return false;
        const hoster = candidate.hoster ?? hosterIdForUrl(candidate.webUrl ?? "");
        if (hosterFilter) return hoster === hosterFilter;
        return hoster !== "porndd";
      });
      const live = candidates.map((candidate) => ({
        title: candidate.title,
        hoster: candidate.hoster ?? hosterIdForUrl(candidate.webUrl ?? "") ?? null,
        source: candidate.sourceLabel,
        url: candidate.webUrl ?? null,
        play: candidate.webUrl
          ? `${base}/l/${seal({ u: candidate.webUrl, ...(candidate.direct ? {} : { h: candidate.hoster }) })}`
          : null,
        direct: candidate.direct === true,
        ...(parseReleaseName(candidate.title).quality ? { quality: parseReleaseName(candidate.title).quality } : {}),
        ...(candidate.size ? { size: candidate.size } : {}),
      }));
      const state = await getIndex();
      const seen = new Set(live.map((item) => item.url).filter(Boolean));
      const apiPage = Math.max(1, Number((req.query as { page?: string }).page ?? 1) || 1);
      const indexedEntries = q
        ? searchFileIndex(entriesForMode(state.entries, mode), q, {
            limit,
            ...(hosterFilter ? { hoster: hosterFilter } : {}),
          })
        : browseFileIndex(entriesForMode(state.entries, mode), {
            ...(hosterFilter ? { hoster: hosterFilter } : {}),
            page: apiPage,
            perPage: limit,
          }).entries;
      if (sort === "newest") indexedEntries.sort((a, b) => b.addedAt - a.addedAt);
      const indexed = indexedEntries
        .filter((entry) => !seen.has(entry.url))
        .map((entry) => ({
          title: entry.title,
          hoster: entry.hoster,
          source: "Index",
          url: entry.url,
          play: `${base}/l/${seal({ u: entry.url, h: entry.hoster })}`,
          direct: false,
          indexed: true,
          ...(parseReleaseName(entry.title).quality ? { quality: parseReleaseName(entry.title).quality } : {}),
          addedAt: entry.addedAt,
        }));
      sendJson(reply, {
        query: q || null,
        mode,
        hoster: hosterFilter || null,
        count: indexed.length + live.length,
        sort,
        index: { entries: state.entries.length, updatedAt: state.updatedAt },
        results: [...indexed, ...live],
      });
    } catch (error) {
      reply.code(500);
      sendJson(reply, { error: String(error) });
    }
  };
  app.get("/api/files", filesApiHandler);

  app.get("/api/files/status", async (_req, reply) => {
    const state = await getIndex();
    sendJson(reply, {
      entries: state.entries.length,
      updatedAt: state.updatedAt,
      hosts: fileIndexOverview(state.entries).hosts,
      sourceCount: fileIndexOverview(state.entries).sources,
      sources: {
        feeds: envConfig.files?.feeds?.map((feed) => feed.name) ?? [],
        pages: envConfig.files?.index?.pages?.map((page) => page.name) ?? [],
      },
      refreshHours: envConfig.files?.index?.refreshHours ?? 6,
    });
  });

  const indexAuthorized = (req: FastifyRequest): boolean => {
    const expected = process.env.FILE_INDEX_TOKEN;
    if (!expected) return false;
    const provided = req.headers["x-index-token"];
    if (typeof provided !== "string") return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  app.post("/api/files/refresh", async (req, reply) => {
    if (!process.env.FILE_INDEX_TOKEN) {
      return reply.code(404).send({ error: "File index refresh is disabled" });
    }
    if (!indexAuthorized(req)) {
      return reply.code(401).send({ error: "Invalid index token" });
    }
    if (!hasIndexSources(envConfig, presets)) {
      return reply.code(400).send({ error: "No feeds, index pages or dorks configured" });
    }
    try {
      const report = await refreshFileIndex(
        envConfig,
        {
          http,
          logger: logger.child({ route: "file-index" }),
          ...(envConfig.files?.smgCookie ? { cookie: envConfig.files.smgCookie } : {}),
        },
        indexFile,
        { presets },
      );
      indexState = await loadFileIndex(indexFile);
      sendJson(reply, report);
    } catch (error) {
      reply.code(500);
      sendJson(reply, { error: String(error) });
    }
  });

  // Hoster links from file search. `/l/<token>` uses no credentials (keyless hosts open directly,
  // others open the hoster page); `/<cfg>/l/<token>` unlocks through the visitor's own accounts.
  const hosterLinkHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header("cache-control", "no-store").header("referrer-policy", "no-referrer");
    const params = req.params as { token?: string; cfg?: string };
    let config = publicConfig;
    if (params.cfg) {
      try {
        config = effectiveConfig(decodeConfig(params.cfg), publicConfig);
      } catch {
        return reply.code(400).send("Invalid addon settings in link");
      }
    }
    let payload: { u?: string; h?: string };
    try {
      payload = open<{ u?: string; h?: string }>(params.token ?? "");
    } catch {
      return reply.code(400).send("Invalid link");
    }
    const target = payload.u;
    if (!target || !/^https?:\/\//i.test(target)) return reply.code(400).send("Invalid target");
    if (payload.h) {
      try {
        const resolved = await resolveHoster(target, {
          http,
          config,
          logger: logger.child({ route: "hoster" }),
        });
        if (resolved?.url) return reply.redirect(resolved.url);
      } catch (error) {
        logger.debug({ err: String(error), hoster: payload.h }, "hoster redirect failed");
      }
    }
    return reply.redirect(target);
  };
  app.get("/l/:token", hosterLinkHandler);
  app.get("/:cfg/l/:token", hosterLinkHandler);

  app.setNotFoundHandler((req, reply) => {
    reply.code(404);
    if (wantsHtml(req)) {
      return sendHtml(
        reply,
        errorPage(
          requestBaseUrl(envConfig, req),
          404,
          "Page not found",
          "That page doesn't exist. Check the link, or head back to the overview.",
        ),
      );
    }
    return reply.send({ error: "Not found" });
  });

  app.setErrorHandler((error, req, reply) => {
    const isConfig = error instanceof ConfigError;
    const status = isConfig ? 400 : ((error as { statusCode?: number }).statusCode ?? 500);
    // Log the route pattern, never the raw URL: it can carry an encoded config with keys.
    if (status >= 500)
      logger.error({ err: String(error), route: req.routeOptions?.url ?? "unknown" }, "request failed");
    reply.code(status);
    const raw = error instanceof Error ? error.message : String(error);
    const message = status >= 500 && !isConfig ? "Something went wrong on our side." : raw;
    if (wantsHtml(req)) {
      return sendHtml(
        reply,
        errorPage(
          requestBaseUrl(envConfig, req),
          status,
          isConfig ? "Invalid addon link" : "Something went wrong",
          message,
        ),
      );
    }
    return reply.send({ error: message });
  });

  if (opts.scheduleIndexRefresh && envConfig.files?.index?.enabled !== false && hasIndexSources(envConfig, presets)) {
    const hours = envConfig.files?.index?.refreshHours ?? 6;
    const refresh = async (): Promise<void> => {
      try {
        const report = await refreshFileIndex(
          envConfig,
          {
            http,
            logger: logger.child({ route: "file-index" }),
            ...(envConfig.files?.smgCookie ? { cookie: envConfig.files.smgCookie } : {}),
          },
          indexFile,
          { presets },
        );
        indexState = await loadFileIndex(indexFile);
        logger.info(
          { total: report.total, added: report.added, sources: report.sources.length },
          "file index refreshed",
        );
      } catch (error) {
        logger.warn({ err: String(error) }, "file index refresh failed");
      }
    };
    initialRefresh = setTimeout(() => void refresh(), 5_000);
    initialRefresh.unref?.();
    if (hours > 0) {
      indexTimer = setInterval(() => void refresh(), hours * 3_600_000);
      indexTimer.unref?.();
    }
  }

  return app;
}

export { ConfigError };
