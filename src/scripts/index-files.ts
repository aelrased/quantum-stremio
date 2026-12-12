import { configFromEnv } from "../core/config.js";
import { createHttp } from "../core/http.js";
import { createLogger } from "../core/logger.js";
import { hasIndexSources, refreshFileIndex } from "../sources/files/indexer.js";
import { fileIndexPath } from "../sources/files/index-store.js";

/**
 * Build or refresh the local FileJoker/hoster index from the configured RSS
 * feeds and listing pages.
 *
 *   npm run index:files
 */

const logger = createLogger({ module: "file-index" });
const config = configFromEnv();

if (!hasIndexSources(config)) {
  console.error(
    "No index sources configured. Set RSS_FEEDS and/or FILE_INDEX_PAGES, then run again.",
  );
  process.exitCode = 1;
} else {
  const path = fileIndexPath();
  const report = await refreshFileIndex(config, { http: createHttp(), logger }, path);
  console.log(
    `Indexed ${report.total} links (${report.added} new) from ${report.scanned} sources → ${path}`,
  );
  for (const source of report.sources) {
    const suffix = source.error ? ` — ${source.error}` : "";
    console.log(`  ${source.name}: ${source.found}${suffix}`);
  }
}
