import type { Config, FileIndexPage, RssFeedConfig } from "../../core/types.js";

/**
 * Ready-made index sources. These are public listings that publish
 * file-hoster links; they change addresses often, so everything is opt-in
 * through FILE_INDEX_PRESETS or `npm run index:files -- --presets`.
 */
export interface IndexPreset {
  id: string;
  name: string;
  kind: "rss" | "page";
  url: string;
  pages?: number;
  follow?: boolean;
  adult?: boolean;
}

export const INDEX_PRESETS: IndexPreset[] = [
  { id: "scnlog", name: "SCNLOG", kind: "rss", url: "https://scnlog.me/feed/" },
  { id: "rlsbb", name: "RlsBB", kind: "rss", url: "https://rlsbb.in/feed/" },
  {
    id: "akiba",
    name: "Akiba-Online",
    kind: "rss",
    url: "https://www.akiba-online.com/forums/-/index.rss",
    adult: true,
  },
  {
    id: "akiba-posts",
    name: "Akiba-Online latest posts",
    kind: "page",
    url: "https://www.akiba-online.com/whats-new/posts/",
    pages: 5,
    follow: true,
    adult: true,
  },
  {
    id: "akiba-jav",
    name: "Akiba JAV downloads",
    kind: "rss",
    url: "https://www.akiba-online.com/forums/fetish-jav-downloads.45/index.rss",
    adult: true,
  },
  {
    id: "akiba-jav-pages",
    name: "Akiba JAV archive",
    kind: "page",
    url: "https://www.akiba-online.com/forums/fetish-jav-downloads.45/",
    pages: 15,
    follow: true,
    adult: true,
  },
  {
    id: "akiba-idol",
    name: "Akiba idol downloads",
    kind: "rss",
    url: "https://www.akiba-online.com/forums/idol-downloads.54/index.rss",
    adult: true,
  },
  {
    id: "akiba-idol-dvd",
    name: "Akiba idol DVD/BluRay",
    kind: "rss",
    url: "https://www.akiba-online.com/forums/idol-dvd-bluray-downloads.55/index.rss",
    adult: true,
  },
  {
    id: "akiba-idol-clips",
    name: "Akiba idol video clips",
    kind: "rss",
    url: "https://www.akiba-online.com/forums/idol-video-clip-downloads.57/index.rss",
    adult: true,
  },
];

/** Parse FILE_INDEX_PRESETS ("all" or a comma list of preset ids). */
export function selectPresets(value: string | undefined): IndexPreset[] {
  if (!value) return [];
  const wanted = value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (!wanted.length) return [];
  if (wanted.includes("all")) return [...INDEX_PRESETS];
  return INDEX_PRESETS.filter((preset) => wanted.includes(preset.id));
}

const SMG_FORUMS = [33, 155, 138];

/**
 * Social Media Girls forum feeds. The forum is the biggest FileJoker source we
 * know of, but threads hide links from guests, so this only activates when a
 * session cookie is configured.
 */
export function smgFeedSources(config: Config): RssFeedConfig[] {
  if (config.files?.enabled === false || config.files?.smg === false) return [];
  if (!config.files?.smgCookie) return [];
  const ids = new Set<number>([...SMG_FORUMS, ...(config.files?.smgForums ?? [])]);
  return [...ids].map((id) => ({
    name: `SMG forum ${id}`,
    url: `https://forums.socialmediagirls.com/forums/${id}/index.rss`,
    adult: true,
  }));
}

export function presetFeeds(presets: IndexPreset[]): RssFeedConfig[] {
  return presets
    .filter((preset) => preset.kind === "rss")
    .map((preset) => ({
      name: preset.name,
      url: preset.url,
      ...(preset.adult ? { adult: true } : {}),
    }));
}

export function presetPages(presets: IndexPreset[]): FileIndexPage[] {
  return presets
    .filter((preset) => preset.kind === "page")
    .map((preset) => ({
      name: preset.name,
      url: preset.url,
      ...(preset.pages ? { pages: preset.pages } : {}),
      ...(preset.follow !== undefined ? { follow: preset.follow } : {}),
    }));
}
