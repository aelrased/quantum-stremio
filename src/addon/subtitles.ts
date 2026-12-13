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

/** ISO 639-1 (our language codes) → the ISO 639-2 codes OpenSubtitles labels subtitles with. */
const ISO3: Record<string, string[]> = {
  en: ["eng"],
  fr: ["fre", "fra"],
  de: ["ger", "deu"],
  es: ["spa", "spl", "spn", "ea"],
  it: ["ita"],
  pt: ["por", "pob", "pb"],
  nl: ["dut", "nld"],
  sv: ["swe"],
  da: ["dan"],
  no: ["nor", "nob", "nno"],
  fi: ["fin"],
  pl: ["pol"],
  cs: ["cze", "ces"],
  hu: ["hun"],
  ro: ["rum", "ron"],
  el: ["gre", "ell"],
  tr: ["tur"],
  ru: ["rus"],
  uk: ["ukr"],
  ar: ["ara"],
  he: ["heb"],
  hi: ["hin"],
  ta: ["tam"],
  te: ["tel"],
  ja: ["jpn"],
  ko: ["kor"],
  zh: ["chi", "zho", "zht", "zhe"],
  th: ["tha"],
  vi: ["vie"],
};

/**
 * Subtitles in the user's preferred languages first (in the order chosen in Configure), everything
 * else after, each group keeping OpenSubtitles' own order.
 */
export function sortSubtitles(subtitles: AddonSubtitle[], preferred: string[]): AddonSubtitle[] {
  if (!preferred.length) return subtitles;
  const rank = new Map<string, number>();
  preferred.forEach((code, i) => {
    for (const iso3 of ISO3[code] ?? [code]) if (!rank.has(iso3)) rank.set(iso3, i);
  });
  const weight = (sub: AddonSubtitle) => rank.get(String(sub.lang ?? "").toLowerCase()) ?? preferred.length;
  return subtitles
    .map((sub, index) => ({ sub, index, w: weight(sub) }))
    .sort((a, b) => a.w - b.w || a.index - b.index)
    .map((entry) => entry.sub);
}

export async function handleSubtitles(
  http: HttpClient,
  type: MediaType,
  id: string,
  signal?: AbortSignal,
  preferred: string[] = [],
): Promise<{ subtitles: AddonSubtitle[] }> {
  try {
    const data = await http.json<{ subtitles?: AddonSubtitle[] }>(
      `${OPENSUBTITLES_BASE}/subtitles/${type}/${encodeURIComponent(id)}.json`,
      { timeoutMs: 10_000, signal },
    );
    return { subtitles: sortSubtitles(Array.isArray(data.subtitles) ? data.subtitles : [], preferred) };
  } catch {
    return { subtitles: [] };
  }
}
