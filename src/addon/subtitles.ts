import type { HttpClient } from "../core/http.js";
import type { MediaType } from "../core/types.js";

/**
 * Stremio subtitles resource. OpenSubtitles v3 is the community service used by
 * Stremio itself; we proxy its JSON so the addon can offer the same catalogue
 * without shipping a second client or storing anything.
 */

const OPENSUBTITLES_BASE = "https://opensubtitles-v3.strem.io";

export interface AddonSubtitle {
  id?: string;
  url?: string;
  lang?: string;
  [key: string]: unknown;
}

export async function handleSubtitles(
  http: HttpClient,
  type: MediaType,
  id: string,
  signal?: AbortSignal,
): Promise<{ subtitles: AddonSubtitle[] }> {
  try {
    const data = await http.json<{ subtitles?: AddonSubtitle[] }>(
      `${OPENSUBTITLES_BASE}/subtitles/${type}/${encodeURIComponent(id)}.json`,
      { timeoutMs: 10_000, signal },
    );
    return { subtitles: Array.isArray(data.subtitles) ? data.subtitles : [] };
  } catch {
    return { subtitles: [] };
  }
}
