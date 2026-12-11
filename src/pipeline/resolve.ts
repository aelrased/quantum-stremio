import { resolvePlayback } from "../core/config.js";
import type { HttpClient } from "../core/http.js";
import type { Candidate, Config, Logger, ResolvedLink, SearchQuery } from "../core/types.js";
import { createDebridProviders, providerChain, resolveWithFallback } from "../debrid/index.js";
import { resolveWebUrl, webHeaders } from "../sources/adult/web.js";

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
