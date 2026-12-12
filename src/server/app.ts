import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import {
  ConfigError,
  configFromEnv,
  decodeConfig,
  effectiveConfig,
  resolvePlayback,
} from "../core/config.js";
import { createHttp, type HttpClient } from "../core/http.js";
import { createLogger } from "../core/logger.js";
import type { Candidate, Config, Logger, MediaType } from "../core/types.js";
import { buildManifest } from "../addon/manifest.js";
import { handleCatalog, type CatalogExtra } from "../addon/catalog.js";
import { handleMeta } from "../addon/meta.js";
import { handleStream, type PlayToken } from "../addon/stream.js";
import { resolveCandidate } from "../pipeline/resolve.js";
import { open, seal } from "../core/tokens.js";
import { handleProxy, proxyUrl } from "./proxy.js";
import { configurePage, landingPage, filesPage, type FileResultView } from "./pages.js";
import { pornddRecent, searchFiles } from "../sources/files/index.js";
import { hosterIdForUrl, hosterLabel, resolveHoster } from "../sources/hosters/index.js";
import { formatBytes } from "../core/util.js";

export interface ServerOptions {
  http?: HttpClient;
  logger?: Logger;
  envConfig?: Config;
  trustProxy?: boolean;
}

function asset(name: string): string {
  const url = new URL(`../../assets/${name}`, import.meta.url);
  return readFileSync(fileURLToPath(url), "utf8");
}

function requestBaseUrl(config: Config, req: FastifyRequest): string {
  if (config.publicUrl) return config.publicUrl.replace(/\/+$/, "");
  const forwardedProto = req.headers["x-forwarded-proto"];
  const forwardedHost = req.headers["x-forwarded-host"];
  const proto =
    (typeof forwardedProto === "string" ? forwardedProto.split(",")[0]?.trim() : undefined) ??
    (req.protocol || "http");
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

export function buildServer(opts: ServerOptions = {}): FastifyInstance {
  const logger = opts.logger ?? createLogger({ module: "server" });
  const http = opts.http ?? createHttp();
  const envConfig = opts.envConfig ?? configFromEnv();
  const app = Fastify({
    logger: false,
    trustProxy: opts.trustProxy ?? true,
    routerOptions: { maxParamLength: 20_000 },
  });

  let icon = "";
  let background = "";
  try {
    icon = asset("icon.svg");
    background = asset("background.svg");
  } catch {
    // Assets are optional in constrained deployments.
  }

  app.get("/health", async (_req, reply) => {
    const providers = Object.keys(envConfig.debrid);
    sendJson(reply, {
      ok: true,
      providers,
      newznab: envConfig.newznab?.length ?? 0,
      prowlarr: Boolean(envConfig.prowlarr),
      adult: {
        tpdb: Boolean(envConfig.adult?.tpdb),
        stashdb: Boolean(envConfig.adult?.stashdb?.key),
      },
      files: {
        porndd: envConfig.files?.porndd !== false,
        smg: envConfig.files?.smg !== false,
        feeds: envConfig.files?.feeds?.length ?? 0,
        hosters: Object.keys(envConfig.files?.hosters ?? {}),
      },
    });
  });

  app.get("/assets/icon.svg", async (_req, reply) => {
    reply.header("content-type", "image/svg+xml").header("cache-control", "public, max-age=86400").send(icon);
  });

  app.get("/assets/background.svg", async (_req, reply) => {
    reply
      .header("content-type", "image/svg+xml")
      .header("cache-control", "public, max-age=86400")
      .send(background);
  });

  app.get("/", async (req, reply) => {
    const base = requestBaseUrl(envConfig, req);
    reply.header("content-type", "text/html; charset=utf-8").send(landingPage(envConfig, base));
  });

  app.get("/configure", async (req, reply) => {
    const base = requestBaseUrl(envConfig, req);
    reply.header("content-type", "text/html; charset=utf-8").send(configurePage(envConfig, base));
  });

  const manifestHandler = (cfg: string | undefined) => async (req: FastifyRequest, reply: FastifyReply) => {
    const config = resolveConfig(cfg, envConfig);
    const base = requestBaseUrl(config, req);
    sendJson(reply, buildManifest(base, config.name));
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
    const config = resolveConfig(params.cfg, envConfig);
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
    const config = resolveConfig(params.cfg, envConfig);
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
    const config = resolveConfig(params.cfg, envConfig);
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
    const config = payload.c;
    const base = requestBaseUrl(config, req);
    try {
      const resolved = await resolveCandidate(config, payload.k, payload.q, {
        http,
        logger: logger.child({ route: "play", id: payload.k.title.slice(0, 60) }),
        baseUrl: base,
        clientIp: req.ip,
      });
      const proxyMode = resolvePlayback(config).proxy;
      const forceProxy =
        mode === "d" || payload.k.protocol === "web" || proxyMode === "always";
      if (forceProxy) {
        const target = proxyUrl(
          base,
          resolved.url,
          resolved.headers,
          mode === "d" ? resolved.filename ?? payload.k.title : undefined,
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


  const filesPageHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const base = requestBaseUrl(envConfig, req);
    const q = String((req.query as { q?: string }).q ?? "").trim().slice(0, 200);
    const hosterFilter = String((req.query as { h?: string }).h ?? "").trim().toLowerCase();
    const ctx = { http, logger: logger.child({ route: "files" }), baseUrl: base };
    let candidates: Candidate[] = [];
    try {
      candidates = q
        ? await searchFiles(envConfig, { type: "movie", title: q, adult: true }, ctx, 60)
        : await pornddRecent({ config: envConfig, ...ctx }, 24);
    } catch (error) {
      logger.warn({ err: String(error) }, "file search failed");
    }
    const filtered = hosterFilter
      ? candidates.filter((candidate) => (candidate.hoster ?? hosterIdForUrl(candidate.webUrl ?? "")) === hosterFilter)
      : candidates;
    const results: FileResultView[] = filtered
      .filter((candidate) => Boolean(candidate.webUrl))
      .map((candidate) => {
        const webUrl = candidate.webUrl as string;
        const hoster = candidate.hoster ?? hosterIdForUrl(webUrl) ?? "generic";
        return {
          title: candidate.title,
          hoster,
          hosterLabel: hosterLabel(hoster),
          source: candidate.sourceLabel,
          ...(candidate.poster ? { poster: candidate.poster } : {}),
          ...(candidate.size ? { size: formatBytes(candidate.size) } : {}),
          ...(candidate.description ? { description: candidate.description } : {}),
          ...(candidate.direct ? {} : { pageUrl: webUrl }),
          playUrl: `${base}/l/${seal({ u: webUrl, ...(candidate.direct ? {} : { h: hoster }) })}`,
        } satisfies FileResultView;
      });
    reply.header("content-type", "text/html; charset=utf-8").send(filesPage(base, q, results, { hoster: hosterFilter }));
  };
  app.get("/files", filesPageHandler);
  app.get("/leaks", filesPageHandler);

  const filesApiHandler = async (req: FastifyRequest, reply: FastifyReply) => {
    const base = requestBaseUrl(envConfig, req);
    const q = String((req.query as { q?: string }).q ?? "").trim().slice(0, 200);
    const limitRaw = Number((req.query as { limit?: string }).limit ?? 30);
    const limit = Number.isFinite(limitRaw) ? Math.min(60, Math.max(1, Math.round(limitRaw))) : 30;
    const hosterFilter = String((req.query as { h?: string }).h ?? "").trim().toLowerCase();
    const ctx = { http, logger: logger.child({ route: "api-files" }), baseUrl: base };
    try {
      const found = q
        ? await searchFiles(envConfig, { type: "movie", title: q, adult: true }, ctx, limit)
        : await pornddRecent({ config: envConfig, ...ctx }, limit);
      const candidates = hosterFilter
        ? found.filter((candidate) => (candidate.hoster ?? hosterIdForUrl(candidate.webUrl ?? "")) === hosterFilter)
        : found;
      sendJson(reply, {
        query: q || null,
        hoster: hosterFilter || null,
        count: candidates.length,
        results: candidates.map((candidate) => ({
          title: candidate.title,
          hoster: candidate.hoster ?? hosterIdForUrl(candidate.webUrl ?? "") ?? null,
          source: candidate.sourceLabel,
          url: candidate.webUrl ?? null,
          play: candidate.webUrl ? `${base}/l/${seal({ u: candidate.webUrl, ...(candidate.direct ? {} : { h: candidate.hoster }) })}` : null,
          direct: candidate.direct === true,
          ...(candidate.poster ? { poster: candidate.poster } : {}),
          ...(candidate.size ? { size: candidate.size } : {}),
        })),
      });
    } catch (error) {
      reply.code(500);
      sendJson(reply, { error: String(error) });
    }
  };
  app.get("/api/files", filesApiHandler);
  app.get("/api/leaks", filesApiHandler);

  app.get("/l/:token", async (req, reply) => {
    let payload: { u?: string; h?: string };
    try {
      payload = open<{ u?: string; h?: string }>((req.params as { token?: string }).token ?? "");
    } catch {
      return reply.code(400).send("Invalid link");
    }
    const target = payload.u;
    if (!target || !/^https?:\/\//i.test(target)) return reply.code(400).send("Invalid target");
    if (payload.h) {
      try {
        const resolved = await resolveHoster(target, {
          http,
          config: envConfig,
          logger: logger.child({ route: "hoster" }),
        });
        if (resolved?.url) return reply.redirect(resolved.url);
      } catch (error) {
        logger.debug({ err: String(error), hoster: payload.h }, "hoster redirect failed");
      }
    }
    return reply.redirect(target);
  });

  return app;
}

export { ConfigError };
