import type { Config } from "../core/types.js";
import { apibaySource } from "./torrent/apibay.js";
import { eztvSource } from "./torrent/eztv.js";
import { knabenSource } from "./torrent/knaben.js";
import { torrentsCsvSource } from "./torrent/torrentscsv.js";
import { ytsSource } from "./torrent/yts.js";
import { createNewznabSource, createProwlarrSource } from "./nzb/newznab.js";
import { createStashdbProvider } from "./adult/stashdb.js";
import { createTpdbProvider } from "./adult/tpdb.js";
import { createWebAdultProvider } from "./adult/web.js";
import type { AdultProvider, Source } from "./types.js";

/** All torrent/NZB sources enabled for this config. */
export function buildSources(config: Config): Source[] {
  const sources: Source[] = [apibaySource, knabenSource, ytsSource, eztvSource, torrentsCsvSource];
  for (const indexer of config.newznab ?? []) {
    sources.push(createNewznabSource(indexer));
  }
  if (config.prowlarr) sources.push(createProwlarrSource(config.prowlarr));
  return sources;
}

/** Adult metadata providers, in display priority order. */
export function buildAdultProviders(config: Config): AdultProvider[] {
  const providers: AdultProvider[] = [];
  const tpdbKey = config.adult?.tpdb ?? process.env.TPDB_KEY;
  const stashKey = config.adult?.stashdb?.key ?? process.env.STASHDB_KEY;
  if (tpdbKey) providers.push(createTpdbProvider(tpdbKey));
  if (stashKey) {
    providers.push(createStashdbProvider(stashKey, config.adult?.stashdb?.url ?? process.env.STASHDB_URL));
  }
  providers.push(createWebAdultProvider());
  return providers.filter((provider) => provider.enabled(config));
}

export function metadataProviders(config: Config): AdultProvider[] {
  return buildAdultProviders(config).filter((provider) => provider.id !== "web");
}
