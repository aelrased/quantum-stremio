import { resolvePlayback } from "../core/config.js";
import type { HttpClient } from "../core/http.js";
import type { Candidate, Config, Logger, ResolvedLink, SearchQuery } from "../core/types.js";
import { createDebridProviders, providerChain, resolveWithFallback } from "../debrid/index.js";
import { resolveWebUrl, webHeaders } from "../sources/adult/web.js";
import { resolveHoster } from "../sources/hosters/index.js";
import { webdavAuthHeaders } from "../sources/files/webdav.js";
import { easynewsAuth, isEasynewsUrl } from "../sources/easynews.js";

export interface ResolveContext {
  http: HttpClient;
  logger: Logger;
  baseUrl: string;
  clientIp?: string;
  signal?: AbortSignal;
}

export async function resolveCandidate(
  config: Config,
  candidate: Candidate,
  query: SearchQuery,
  ctx: ResolveContext,
): Promise<ResolvedLink> {
  if (candidate.protocol === "web") {
    const pageUrl = candidate.webUrl;
    if (!pageUrl) throw new Error("Web candidate has no URL");
    if (candidate.sourceId === "easynews") {
      // The login is added here, server-side, and only ever sent to Easynews itself.
      if (!config.easynews) throw new Error("Easynews is not configured for this account");
      if (!isEasynewsUrl(pageUrl)) throw new Error("Not an Easynews link");
      return { url: pageUrl, headers: easynewsAuth(config.easynews), filename: candidate.title };
    }
    if (candidate.direct) {
      return {
        url: pageUrl,
        headers: {
          ...webHeaders(pageUrl),
          // The visitor's own WebDAV drive needs their Basic auth; it stays inside the sealed
          // proxy token and is only attached for URLs inside the configured folder.
          ...(candidate.webdav ? webdavAuthHeaders(config, pageUrl) : {}),
        },
        ...(candidate.title ? { filename: candidate.title } : {}),
      };
    }
    const hoster = candidate.hoster;
    if (hoster) {
      const resolved = await resolveHoster(pageUrl, {
        http: ctx.http,
        config,
        logger: ctx.logger,
        baseUrl: ctx.baseUrl,
        ...(ctx.signal ? { signal: ctx.signal } : {}),
      });
      if (resolved) {
        return {
          url: resolved.url,
          ...(resolved.hls ? { hls: true } : {}),
          // Host-specific headers (a GoFile account cookie) stay server-side in the sealed proxy token.
          headers: { ...webHeaders(resolved.url), ...(resolved.headers ?? {}) },
          filename: resolved.filename ?? candidate.title,
        };
      }
    }
    const resolved = await resolveWebUrl(pageUrl);
    return {
      url: resolved.url,
      hls: resolved.hls,
      headers: webHeaders(pageUrl),
      ...(candidate.title ? { filename: candidate.title } : {}),
    };
  }

  const providers = createDebridProviders(config);
  if (!providers.length) throw new Error("No debrid provider is configured for this account");
  const chain = providerChain(candidate, providers);
  if (!chain.length) {
    throw new Error(
      candidate.protocol === "nzb"
        ? "No Usenet-capable debrid provider is configured (TorBox or Offcloud required)"
        : "No debrid provider supports this result",
    );
  }
  const playback = resolvePlayback(config);
  return resolveWithFallback(
    config,
    candidate,
    query,
    chain,
    {
      http: ctx.http,
      logger: ctx.logger,
      key: "",
      baseUrl: ctx.baseUrl,
      ...(ctx.clientIp ? { clientIp: ctx.clientIp } : {}),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    },
    playback.resolveTimeoutMs,
  );
}
