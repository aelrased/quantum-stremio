import { configFromEnv } from "../core/config.js";
import { createHttp } from "../core/http.js";
import { createLogger } from "../core/logger.js";
import { DEFAULT_DORKS, resolveDorkProvider } from "../sources/files/discovery.js";
import { hasIndexSources, refreshFileIndex } from "../sources/files/indexer.js";
import { fileIndexPath } from "../sources/files/index-store.js";
import { selectPresets } from "../sources/files/presets.js";

/**
 * Build or refresh the local FileJoker/hoster index from feeds, listing pages,
 * presets and dorks.
 *
 *   npm run index:files
 *   npm run index:files -- --dorks
 *   npm run index:files -- --dorks --presets
 */

const args = new Set(process.argv.slice(2));
const logger = createLogger({ module: "file-index" });
const config = configFromEnv();
const presets = selectPresets(process.env.FILE_INDEX_PRESETS ?? (args.has("--presets") ? "all" : undefined));
const dorks = args.has("--dorks") ? DEFAULT_DORKS : undefined;
const configuredDorks = dorks ?? config.files?.index?.dorks ?? [];

if (!hasIndexSources(config, presets) && !configuredDorks.length) {
  console.error(
    "No index sources configured. Set RSS_FEEDS, FILE_INDEX_PAGES, FILE_INDEX_PRESETS or FILE_INDEX_DORKS,\n" +
      "or run `npm run index:files -- --dorks --presets`.",
  );
  process.exitCode = 1;
} else {
  const path = fileIndexPath();
  if (configuredDorks.length) {
    console.log(
      `Dorks: ${configuredDorks.length} via ${resolveDorkProvider(config)}` +
        (presets.length ? ` · presets: ${presets.map((preset) => preset.id).join(", ")}` : ""),
    );
  }
  const report = await refreshFileIndex(
    config,
    {
      http: createHttp(),
      logger,
      ...(config.files?.smgCookie ? { cookie: config.files.smgCookie } : {}),
    },
    path,
    { presets, ...(dorks ? { dorks } : {}) },
  );
  console.log(
    `Indexed ${report.total} links (${report.added} new) from ${report.scanned} sources → ${path}`,
  );
  for (const source of report.sources) {
    const suffix = source.error ? ` — ${source.error}` : "";
    console.log(`  ${source.name}: ${source.found}${suffix}`);
  }
}
