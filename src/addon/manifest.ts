import { listKey } from "../meta/lists.js";
import { adultEnabled, fileCatalogsEnabled } from "../core/config.js";
import type { Config, Manifest } from "../core/types.js";
import { VERSION } from "../version.js";

export const ADDON_ID = "community.quantum";

const MOVIE_GENRES = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "History",
  "Horror",
  "Music",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Sport",
  "Thriller",
  "War",
  "Western",
];

const SERIES_GENRES = [
  "Action",
  "Adventure",
  "Animation",
  "Comedy",
  "Crime",
  "Documentary",
  "Drama",
  "Family",
  "Fantasy",
  "History",
  "Horror",
  "Mystery",
  "Romance",
  "Sci-Fi",
  "Sport",
  "Thriller",
  "War",
  "Western",
];

const ANIME_GENRES = [
  "Action",
  "Adventure",
  "Comedy",
  "Drama",
  "Ecchi",
  "Fantasy",
  "Horror",
  "Mahou Shoujo",
  "Mecha",
  "Music",
  "Mystery",
  "Psychological",
  "Romance",
  "Sci-Fi",
  "Slice of Life",
  "Sports",
  "Supernatural",
  "Thriller",
];

const ADULT_GENRES = [
  "Trending",
  "Amateur",
  "Anal",
  "Asian",
  "BBW",
  "BDSM",
  "Big Tits",
  "Blonde",
  "Brunette",
  "Cosplay",
  "Creampie",
  "Ebony",
  "Fetish",
  "Gangbang",
  "Hentai",
  "Interracial",
  "Latina",
  "Lesbian",
  "MILF",
  "POV",
  "Teen",
  "Threesome",
  "OnlyFans",
  "Brazzers",
  "Reality Kings",
  "Blacked",
  "Tushy",
  "Vixen",
  "TeamSkeet",
  "Mofos",
];

const ADULT_FILE_GENRES = ["4K", "1080p", "720p", "FileJoker", "K2S", "TezFiles", "OnlyFans", "Megathreads", "Fetish"];

const FILE_GENRES = [
  "4K",
  "1080p",
  "720p",
  "TV",
  "Films",
  "FileJoker",
  "K2S",
  "TezFiles",
  "GoFile",
  "Bunkr",
  "Turbo.cr",
  "OnlyFans",
  "Megathreads",
  "Fetish",
];

/** "user/my-list-slug" -> "My list slug". */
function listTitle(ref: string): string {
  const slug = ref.split("/").pop() ?? ref;
  const words = slug.replace(/[-_.]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : ref;
}

export function buildManifest(
  baseUrl: string,
  config: Config,
  name?: string,
  opts: { ownDebrid?: boolean } = {},
): Manifest {
  const logo = `${baseUrl}/assets/icon-256.png`;
  const adult = adultEnabled(config);
  const files = fileCatalogsEnabled(config);
  const catalogs: Manifest["catalogs"] = [
    {
      type: "movie",
      id: "quantum-movies",
      name: "Quantum · Search movies",
      extra: [{ name: "search", isRequired: true }, { name: "skip" }],
    },
    {
      type: "series",
      id: "quantum-series",
      name: "Quantum · Search series",
      extra: [{ name: "search", isRequired: true }, { name: "skip" }],
    },
    {
      type: "movie",
      id: "quantum-movies-discover",
      name: "Quantum · Movies",
      extra: [{ name: "genre", options: MOVIE_GENRES }, { name: "skip" }],
      genres: MOVIE_GENRES,
    },
    {
      type: "series",
      id: "quantum-series-discover",
      name: "Quantum · Series",
      extra: [{ name: "genre", options: SERIES_GENRES }, { name: "skip" }],
      genres: SERIES_GENRES,
    },
    {
      type: "movie",
      id: "quantum-movies-rating",
      name: "Quantum · Top rated",
      extra: [{ name: "genre", options: MOVIE_GENRES }, { name: "skip" }],
      genres: MOVIE_GENRES,
    },
    {
      type: "series",
      id: "quantum-series-rating",
      name: "Quantum · Top rated series",
      extra: [{ name: "genre", options: SERIES_GENRES }, { name: "skip" }],
      genres: SERIES_GENRES,
    },
    {
      type: "series",
      id: "quantum-anime",
      name: "Quantum · Anime",
      extra: [{ name: "search", isRequired: true }, { name: "skip" }],
      genres: ANIME_GENRES,
    },
    {
      type: "series",
      id: "quantum-anime-trending",
      name: "Quantum · Anime trending",
      extra: [{ name: "skip" }],
      genres: ANIME_GENRES,
    },
    {
      type: "series",
      id: "quantum-anime-season",
      name: "Quantum · This season",
      extra: [{ name: "skip" }],
      genres: ANIME_GENRES,
    },
    {
      type: "movie",
      id: "quantum-anime-movies",
      name: "Quantum · Anime films",
      extra: [{ name: "search" }, { name: "skip" }],
      genres: ANIME_GENRES,
    },
    {
      type: "movie",
      id: "quantum-archive",
      name: "Quantum · Public domain",
      extra: [{ name: "search", isRequired: true }, { name: "skip" }],
    },
  ];

  // "Your debrid library": opt-in, and only with the user's own debrid key.
  const ownDebrid = opts.ownDebrid ?? Object.keys(config.debrid).length > 0;
  if (config.library && ownDebrid) {
    for (const type of ["movie", "series"] as const) {
      catalogs.push({ type, id: "quantum-library", name: "Your debrid library", extra: [{ name: "skip" }] });
    }
  }

  // Trakt / MDBList lists, one row per type. Lists without a key are left out.
  (config.lists ?? []).forEach((list, index) => {
    if (!listKey(config, list.source)) return;
    const name = list.name || listTitle(list.id);
    for (const type of ["movie", "series"] as const) {
      catalogs.push({ type, id: `quantum-list-${index}`, name, extra: [{ name: "skip" }] });
    }
  });

  if (adult) {
    catalogs.push(
      {
        type: "movie",
        id: "quantum-adult",
        name: "Quantum · Adult",
        extra: [{ name: "search", isRequired: true }, { name: "genre", options: ADULT_GENRES }, { name: "skip" }],
        genres: ADULT_GENRES,
      },
      {
        type: "movie",
        id: "quantum-adult-recent",
        name: "Quantum · Adult new",
        extra: [{ name: "genre", options: ADULT_GENRES }, { name: "skip" }],
        genres: ADULT_GENRES,
      },
      ...(files
        ? [
            {
              type: "movie" as const,
              id: "quantum-adult-files",
              name: "Quantum · Adult files",
              extra: [{ name: "genre", options: ADULT_FILE_GENRES }, { name: "skip" }],
              genres: ADULT_FILE_GENRES,
            },
          ]
        : []),
    );
  }

  if (files) {
    catalogs.push(
      {
        type: "movie",
        id: "quantum-files",
        name: "Quantum · File search",
        extra: [{ name: "search", isRequired: true }, { name: "genre", options: FILE_GENRES }, { name: "skip" }],
        genres: FILE_GENRES,
      },
      {
        type: "movie",
        id: "quantum-files-recent",
        name: "Quantum · New files",
        extra: [{ name: "genre", options: FILE_GENRES }, { name: "skip" }],
        genres: FILE_GENRES,
      },
    );
  }

  // The visitor's own Nextcloud/WebDAV folder as a browsable row in Discover.
  if (config.files?.webdav) {
    catalogs.push({
      type: "movie",
      id: "quantum-webdav",
      name: `Quantum · ${config.files.webdav.name?.trim() || "My cloud"}`,
      extra: [{ name: "skip" }],
    });
  }

  return {
    id: ADDON_ID,
    version: VERSION,
    name: name?.trim() || "Quantum",
    description:
      "Quantum — every source you already use, in one Stremio addon: torrents, Usenet, anime, " +
      "public-domain film and your own file feeds, resolved through the debrid accounts you pay for. " +
      "Relevance-ranked, deduplicated, cached-first.",
    logo,
    background: `${baseUrl}/assets/background.svg`,
    types: ["movie", "series"],
    resources: [
      {
        name: "catalog",
        types: ["movie", "series"],
      },
      {
        name: "meta",
        types: ["movie", "series"],
        idPrefixes: ["tt", "anilist:", "quantum:"],
      },
      {
        name: "stream",
        types: ["movie", "series"],
        idPrefixes: ["tt", "anilist:", "quantum:"],
      },
      ...(config.subtitles === false
        ? []
        : [
            {
              name: "subtitles",
              types: ["movie", "series"],
              idPrefixes: ["tt"],
            },
          ]),
    ],
    catalogs,
    idPrefixes: ["tt", "anilist:", "quantum:"],
    behaviorHints: {
      // Stremio opens <addon base>/configure, i.e. /<cfg>/configure, which reloads these settings.
      configurable: true,
      ...(adult ? { adult: true } : {}),
    },
  };
}
