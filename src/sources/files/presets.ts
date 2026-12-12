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
  /** Listing pages to crawl, or for WordPress feeds the number of `?paged=N` feed pages. */
  pages?: number;
  /** Items per listing page for `{offset}` URLs. */
  step?: number;
  follow?: boolean;
  adult?: boolean;
}

export const INDEX_PRESETS: IndexPreset[] = [
  { id: "scnlog", name: "SCNLOG", kind: "rss", url: "https://scnlog.me/feed/" },
  { id: "rlsbb", name: "RlsBB", kind: "rss", url: "https://rlsbb.in/feed/" },
  // Mainstream film and TV release blogs. Posts carry Rapidgator, Nitroflare, DDownload and
  // 1fichier links (playable .mkv/.mp4) that debrid services unlock. Their robots.txt allows "*";
  // the indexer checks it on every fetch anyway.
  { id: "rlsbb-movies", name: "RlsBB Movies", kind: "rss", url: "https://rlsbb.in/category/movies/feed/" },
  { id: "rlsbb-tv", name: "RlsBB TV", kind: "rss", url: "https://rlsbb.in/category/tv-shows/feed/" },
  {
    id: "rlsbb-movies-archive",
    name: "RlsBB Movies",
    kind: "page",
    url: "https://rlsbb.in/category/movies/page/{page}/",
    pages: 10,
    follow: false,
  },
  {
    id: "rlsbb-tv-archive",
    name: "RlsBB TV",
    kind: "page",
    url: "https://rlsbb.in/category/tv-shows/page/{page}/",
    pages: 10,
    follow: false,
  },
  // SCNLOG's WordPress feeds page with ?paged=N (RlsBB's ignore it, hence its listing archives).
  { id: "scnlog-movies", name: "SCNLOG Movies", kind: "rss", url: "https://scnlog.me/movies/feed/", pages: 3 },
  { id: "scnlog-tv", name: "SCNLOG TV", kind: "rss", url: "https://scnlog.me/tv-shows/feed/", pages: 3 },
  { id: "scnlog-foreign", name: "SCNLOG Foreign", kind: "rss", url: "https://scnlog.me/foreign/feed/", pages: 2 },
  // Adult. Professional studio releases on Nitroflare/DDownload, JAV on Rapidgator/Nitroflare,
  // and PornBB's studio, HD, movie, model, JAV and VR sections (rich in FileJoker and K2S links).
  // Amateur/"homemade", celebrity and webcam sections are deliberately not indexed.
  { id: "scnlog-xxx", name: "SCNLOG XXX", kind: "rss", url: "https://scnlog.me/xxx/feed/", pages: 5, adult: true },
  { id: "jav-load", name: "JAV-Load", kind: "rss", url: "https://jav-load.com/feed/", pages: 10, adult: true },
  ...(
    [
      ["pornbb-videos", "PornBB XXX Videos", "xxx-videos-f3", 4],
      ["pornbb-hd", "PornBB HD Videos", "xxx-high-definition-videos-f42", 4],
      ["pornbb-movies", "PornBB XXX Movies", "xxx-movies-f1", 2],
      ["pornbb-models", "PornBB Model Videos", "erotic-and-porn-models-videos-f45", 2],
      ["pornbb-jav", "PornBB JAV", "jav-videos-and-movies-f47", 2],
      ["pornbb-vr", "PornBB VR", "virtual-reality-and-3d-porn-f49", 1],
    ] as const
  ).map(
    ([id, name, slug, pages]): IndexPreset => ({
      id,
      name,
      kind: "page",
      url: `https://www.pornbb.org/${slug}-{offset}.html`,
      pages,
      step: 50,
      follow: true,
      adult: true,
    }),
  ),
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
    .flatMap((preset) =>
      Array.from({ length: pageDepth(preset) ?? 1 }, (_, i) => ({
        name: preset.name,
        url: i === 0 ? preset.url : `${preset.url}${preset.url.includes("?") ? "&" : "?"}paged=${i + 1}`,
        ...(preset.adult ? { adult: true } : {}),
      })),
    );
}

/**
 * Listing (or WordPress feed) pages to crawl for a paged preset. `FILE_INDEX_PAGE_DEPTH` raises it for a one-off
 * backfill, e.g. `FILE_INDEX_PAGE_DEPTH=40 npm run index:files -- --presets` (max 50).
 */
function pageDepth(preset: IndexPreset): number | undefined {
  if (!preset.pages) return undefined;
  const override = Math.round(Number(process.env.FILE_INDEX_PAGE_DEPTH ?? ""));
  return Number.isFinite(override) && override > preset.pages ? Math.min(50, override) : preset.pages;
}

export function presetPages(presets: IndexPreset[]): FileIndexPage[] {
  return presets
    .filter((preset) => preset.kind === "page")
    .map((preset) => ({
      name: preset.name,
      url: preset.url,
      ...(pageDepth(preset) ? { pages: pageDepth(preset) } : {}),
      ...(preset.step ? { step: preset.step } : {}),
      ...(preset.follow !== undefined ? { follow: preset.follow } : {}),
    }));
}
