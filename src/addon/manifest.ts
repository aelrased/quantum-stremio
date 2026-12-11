import type { Manifest } from "../core/types.js";
import { VERSION } from "../version.js";

export const ADDON_ID = "community.quantum";

const ADULT_GENRES = [
  "Trending",
  "Amateur",
  "Anal",
  "Asian",
  "BBW",
  "Big Tits",
  "Blonde",
  "Brunette",
  "Creampie",
  "Ebony",
  "Fetish",
  "Gangbang",
  "Hentai",
  "Interracial",
  "JAV",
  "Latina",
  "Lesbian",
  "MILF",
  "POV",
  "Teen",
  "Threesome",
];

export function buildManifest(baseUrl: string, name?: string): Manifest {
  const logo = `${baseUrl}/assets/icon.svg`;
  return {
    id: ADDON_ID,
    version: VERSION,
    name: name?.trim() || "Quantum",
    description:
      "Quantum — fast, smart search across torrents, Usenet and adult sites, with multi-debrid playback. " +
      "Real-Debrid, TorBox, AllDebrid, Debrid-Link and Offcloud supported.",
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
        idPrefixes: ["tt", "quantum:"],
      },
      {
        name: "stream",
        types: ["movie", "series"],
        idPrefixes: ["tt", "quantum:"],
      },
    ],
    catalogs: [
      {
        type: "movie",
        id: "quantum-movies",
        name: "Quantum · Movies",
        extra: [{ name: "search", isRequired: true }, { name: "skip" }],
      },
      {
        type: "series",
        id: "quantum-series",
        name: "Quantum · Series",
        extra: [{ name: "search", isRequired: true }, { name: "skip" }],
      },
      {
        type: "movie",
        id: "quantum-adult",
        name: "Quantum · Adult",
        extra: [
          { name: "search", isRequired: true },
          { name: "genre", options: ADULT_GENRES },
          { name: "skip" },
        ],
        genres: ADULT_GENRES,
      },
      {
        type: "movie",
        id: "quantum-adult-recent",
        name: "Quantum · Recent Adult",
        extra: [{ name: "skip" }],
        genres: ADULT_GENRES,
      },
    ],
    idPrefixes: ["tt", "quantum:"],
    behaviorHints: {
      configurable: { url: `${baseUrl}/configure` },
      adult: true,
    },
  };
}
