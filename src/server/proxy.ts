import { Readable, pipeline } from "node:stream";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { HttpClient } from "../core/http.js";
import type { Logger } from "../core/types.js";
import { open, seal } from "../core/tokens.js";

export interface ProxyPayload {
  u: string;
  h?: Record<string, string>;
  /** force attachment */
  a?: string;
}

export function proxyUrl(
  baseUrl: string,
  target: string,
  headers?: Record<string, string>,
  attachment?: string,
): string {
  const payload: ProxyPayload = {
    u: target,
    ...(headers && Object.keys(headers).length ? { h: headers } : {}),
    ...(attachment ? { a: attachment } : {}),
  };
  return `${baseUrl}/x/${seal(payload)}`;
}

function isPlaylist(url: string, contentType: string | null): boolean {
  if (contentType && /mpegurl/i.test(contentType)) return true;
  try {
    return /\.m3u8(?:$|\?)/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

function rewritePlaylist(body: string, baseUrl: string, target: string, headers?: Record<string, string>): string {
  let base: URL;
  try {
    base = new URL(target);
  } catch {
    return body;
  }
  const rewrite = (uri: string): string => {
    try {
      return proxyUrl(baseUrl, new URL(uri, base).toString(), headers);
    } catch {
      return uri;
    }
  };
  return body
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri: string) => `URI="${rewrite(uri)}"`);
      }
      return rewrite(trimmed);
    })
    .join("\n");
}

function safeFilename(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return (
    value
      .replace(/[\r\n"]/g, "")
      .trim()
      .slice(0, 180) || undefined
  );
}

export interface ProxyDeps {
  http: HttpClient;
  logger: Logger;
  baseUrl: string;
}

/** Last two labels of a host name ("dl.easynews.com" -> "easynews.com"). */
function siteOf(host: string): string {
  return host.split(".").slice(-2).join(".");
}

/**
 * Fetch, following redirects by hand when the request carries credentials. `fetch` drops the
 * Authorization header on any cross-origin redirect; services such as Easynews redirect to a
 * download farm on a sibling host, so credentials are kept for hosts on the same site and dropped
 * everywhere else.
 */
async function fetchKeepingAuth(http: HttpClient, url: string, headers: Record<string, string>): Promise<Response> {
  if (!headers.authorization) return http.raw(url, { headers, timeoutMs: 60_000, retries: 1 });
  const site = siteOf(new URL(url).hostname);
  let target = url;
  let sendHeaders = headers;
  for (let hop = 0; hop < 5; hop++) {
    const response = await http.raw(target, {
      headers: sendHeaders,
      timeoutMs: 60_000,
      retries: 1,
      redirect: "manual",
      throwOnError: false,
    });
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) {
      if (response.status >= 400) {
        await response.body?.cancel().catch(() => undefined);
        throw new Error(`HTTP ${response.status} for ${new URL(target).host}`);
      }
      return response;
    }
    await response.body?.cancel().catch(() => undefined);
    const next = new URL(location, target);
    if (next.protocol !== "https:" && next.protocol !== "http:") throw new Error("Unsupported redirect");
    if (siteOf(next.hostname) !== site) {
      const { authorization: _drop, ...rest } = sendHeaders;
      sendHeaders = rest;
    }
    target = next.toString();
  }
  throw new Error("Too many redirects");
}

export async function handleProxy(req: FastifyRequest, reply: FastifyReply, deps: ProxyDeps): Promise<void> {
  const token = (req.params as { token?: string }).token;
  if (!token) {
    reply.code(400).send("Missing proxy token");
    return;
  }
  let payload: ProxyPayload;
  try {
    payload = open<ProxyPayload>(token);
  } catch {
    reply.code(400).send("Invalid proxy token");
    return;
  }
  if (!/^https?:\/\//i.test(payload.u)) {
    reply.code(400).send("Invalid proxy target");
    return;
  }

  const headers: Record<string, string> = { ...(payload.h ?? {}) };
  const range = req.headers.range;
  if (typeof range === "string") headers.range = range;

  let upstream: Response;
  try {
    upstream = await fetchKeepingAuth(deps.http, payload.u, headers);
  } catch (error) {
    deps.logger.warn({ err: String(error), url: payload.u }, "proxy upstream failed");
    reply.code(502).send("Upstream fetch failed");
    return;
  }

  const contentType = upstream.headers.get("content-type");
  if (isPlaylist(payload.u, contentType)) {
    const text = await upstream.text();
    reply
      .code(upstream.status)
      .header("content-type", "application/vnd.apple.mpegurl")
      .header("cache-control", "no-cache")
      .send(rewritePlaylist(text, deps.baseUrl, payload.u, payload.h));
    return;
  }

  const out: Record<string, string> = {};
  for (const name of [
    "content-type",
    "content-length",
    "accept-ranges",
    "content-range",
    "etag",
    "last-modified",
    "cache-control",
  ]) {
    const value = upstream.headers.get(name);
    if (value) out[name] = value;
  }
  if (payload.a) {
    out["content-disposition"] = `attachment; filename="${safeFilename(payload.a) ?? "download"}"`;
  }

  if (!upstream.body) {
    reply.code(upstream.status).headers(out).send();
    return;
  }

  // Fastify's reply.send() does not reliably drain a web-stream-derived
  // Readable, so write straight to the socket.
  reply.hijack();
  reply.raw.writeHead(upstream.status, out);
  pipeline(Readable.fromWeb(upstream.body as never), reply.raw, (error) => {
    if (error) {
      deps.logger.debug({ err: String(error), url: payload.u }, "proxy stream ended early");
      reply.raw.destroy();
    }
  });
}
