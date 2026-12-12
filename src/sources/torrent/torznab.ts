import { XMLParser } from "fast-xml-parser";
import type { Candidate, SearchQuery, TorznabIndexerConfig } from "../../core/types.js";
import { looksAdult, parseReleaseName } from "../../core/title.js";
import { parseSize } from "../../core/util.js";
import { asArray, firstNumber, firstString } from "./common.js";
import type { Source, SourceContext } from "../types.js";

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  allowBooleanAttributes: true,
});

interface TorznabItem {
  title?: unknown;
  link?: unknown;
  guid?: unknown;
  pubDate?: unknown;
  size?: unknown;
  enclosure?: unknown;
  "torznab:attr"?: unknown;
  "newznab:attr"?: unknown;
}

function attrMap(item: TorznabItem): Map<string, string> {
  const map = new Map<string, string>();
  for (const attr of [...asArray(item["torznab:attr"]), ...asArray(item["newznab:attr"])]) {
    if (attr && typeof attr === "object") {
      const name = (attr as Record<string, unknown>)["@_name"];
      const value = (attr as Record<string, unknown>)["@_value"];
      if (typeof name === "string" && value !== undefined) map.set(name.toLowerCase(), String(value));
    }
  }
  return map;
}

function normalizeBaseUrl(base: string): string {
  const url = new URL(base);
  if (url.pathname === "" || url.pathname === "/") url.pathname = "/api";
  return url.toString();
}

/**
 * Generic Torznab client. Works with Jackett, Prowlarr's per-indexer endpoints,
 * and any private tracker exposing Torznab.
 */
export function createTorznabSource(indexer: TorznabIndexerConfig): Source {
  return {
    id: `torznab:${indexer.name}`,
    label: `Torznab/${indexer.name}`,
    protocol: "torrent",
    supports(query) {
      return Boolean(query.title);
    },
    async search(query: SearchQuery, ctx: SourceContext, limit: number): Promise<Candidate[]> {
      const url = new URL(normalizeBaseUrl(indexer.url));
      url.searchParams.set("t", "search");
      url.searchParams.set("apikey", indexer.key);
      url.searchParams.set("extended", "1");
      url.searchParams.set("limit", String(Math.min(100, Math.max(20, limit))));
      url.searchParams.set("q", query.title);
      if (indexer.categories?.length) url.searchParams.set("cat", indexer.categories.join(","));
      const response = await ctx.http.text(url.toString(), {
        timeoutMs: 14_000,
        signal: ctx.signal,
        publicOnly: true,
        headers: { accept: "application/rss+xml, application/xml, application/json" },
      });
      if (!response.body.trim()) return [];
      const parsed = xmlParser.parse(response.body) as Record<string, unknown>;
      const rss = parsed.rss as Record<string, unknown> | undefined;
      const channel = (rss?.channel ?? parsed.channel) as Record<string, unknown> | undefined;
      const items = asArray(channel?.item as TorznabItem | TorznabItem[]);
      const out: Candidate[] = [];
      for (const item of items) {
        const title = firstString(item.title);
        if (!title) continue;
        const attrs = attrMap(item);
        const magnet =
          firstString(attrs.get("magneturl"), attrs.get("magnet")) ??
          (firstString(item.link)?.startsWith("magnet:") ? firstString(item.link) : undefined);
        const infoHash = firstString(attrs.get("infohash"), attrs.get("hash"));
        const enclosure = Array.isArray(item.enclosure) ? item.enclosure[0] : item.enclosure;
        const enclosureUrl =
          enclosure && typeof enclosure === "object"
            ? firstString((enclosure as Record<string, unknown>)["@_url"])
            : undefined;
        if (!infoHash && !magnet && !enclosureUrl) continue;
        const adult = /\bxxx\b|adult|porn/i.test(title) || looksAdult(title);
        if (query.adult ? !adult : adult) continue;
        const parsedName = parseReleaseName(title);
        const size = firstNumber(attrs.get("size"), item.size, parseSize(firstString(item.size)));
        const seeders = firstNumber(attrs.get("seeders"), attrs.get("seed"));
        const peers = firstNumber(attrs.get("peers"), attrs.get("leechers"));
        out.push({
          key: infoHash ? `t:${infoHash.toLowerCase()}` : `t:torznab:${title}:${size ?? 0}`,
          title,
          parsed: {
            ...parsedName,
            ...(parsedName.season === undefined && query.season !== undefined ? { season: query.season } : {}),
            ...(parsedName.episode === undefined && query.episode !== undefined ? { episode: query.episode } : {}),
            ...(parsedName.adult || adult ? { adult: true } : {}),
          },
          protocol: "torrent",
          sourceId: "torznab",
          sourceLabel: `Torznab/${indexer.name}`,
          ...(infoHash ? { infoHash: infoHash.toLowerCase() } : {}),
          ...(magnet ? { magnet } : {}),
          ...(size ? { size } : {}),
          ...(seeders !== undefined ? { seeders } : {}),
          ...(peers !== undefined ? { peers } : {}),
          ...(firstString(item.pubDate) ? { pubDate: firstString(item.pubDate) } : {}),
          ...(parsedName.year ? { year: parsedName.year } : query.year ? { year: query.year } : {}),
          ...(adult ? { adult: true } : {}),
        });
        if (out.length >= limit) break;
      }
      return out;
    },
  };
}
