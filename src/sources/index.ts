import type { Config } from "../core/types.js";
import { apibaySource } from "./torrent/apibay.js";
import { archiveSource } from "./torrent/archive.js";
import { eztvSource } from "./torrent/eztv.js";
import { knabenSource } from "./torrent/knaben.js";
import { nyaaSource } from "./torrent/nyaa.js";
import { torrentsCsvSource } from "./torrent/torrentscsv.js";
import { createTorznabSource } from "./torrent/torznab.js";
import { ytsSource } from "./torrent/yts.js";
import { createNewznabSource, createProwlarrSource } from "./nzb/newznab.js";
import { createFansdbProvider, createStashdbProvider } from "./adult/stashdb.js";
import { createTpdbProvider } from "./adult/tpdb.js";
import { createWebAdultProvider } from "./adult/web.js";
import { fileSources, filesEnabled } from "./files/index.js";
import { indexSource } from "./files/index-source.js";
import { createWebdavSource } from "./files/webdav.js";
import { easynewsSource } from "./easynews.js";
import type { AdultProvider, Source } from "./types.js";

/** All torrent/NZB/web sources enabled for this config. */
export function buildSources(config: Config): Source[] {
  const sources: Source[] = [
    apibaySource,
    knabenSource,
    ytsSource,
    eztvSource,
    torrentsCsvSource,
    nyaaSource,
    archiveSource,
  ];
  for (const indexer of config.torznab ?? []) {
    sources.push(createTorznabSource(indexer));
  }
  for (const indexer of config.newznab ?? []) {
    sources.push(createNewznabSource(indexer));
  }
  if (config.prowlarr) sources.push(createProwlarrSource(config.prowlarr));
  if (config.easynews) sources.push(easynewsSource);
  sources.push(...fileSources(config));
  // The visitor's own Nextcloud/WebDAV videos, searched live (never written to the shared index).
  if (config.files?.webdav && filesEnabled(config)) sources.push(createWebdavSource(config.files.webdav));
  // Mainstream file-host releases from the local index (only with a debrid account).
  sources.push(indexSource);
  return sources;
}

/** Adult metadata providers, in display priority order. */
export function buildAdultProviders(config: Config): AdultProvider[] {
  const providers: AdultProvider[] = [];
  // Keys come only from the resolved config: the user's own, or the operator's when
  // SHARE_SERVER_KEYS merged them in (ADR 0002). A StashDB key is only ever sent to the URL
  // configured alongside it, never to a URL from somewhere else.
  const tpdbKey = config.adult?.tpdb;
  const stash = config.adult?.stashdb;
  const fansdbKey = config.adult?.fansdb;
  if (tpdbKey) providers.push(createTpdbProvider(tpdbKey));
  if (stash?.key) providers.push(createStashdbProvider(stash.key, stash.url));
  if (fansdbKey) providers.push(createFansdbProvider(fansdbKey));
  providers.push(createWebAdultProvider());
  return providers.filter((provider) => provider.enabled(config));
}

export function metadataProviders(config: Config): AdultProvider[] {
  return buildAdultProviders(config).filter((provider) => provider.id !== "web");
}
