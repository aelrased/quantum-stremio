/**
 * Language tags in release names.
 *
 * Scene and P2P releases mark non-English audio or subtitles with words such as FRENCH, GERMAN,
 * iTA, MULTi or NORDiC. Untagged releases are almost always English. Only the part of the name
 * after the title is scanned (from the year, episode or first quality tag on), so a film called
 * "The French Dispatch" is not mistaken for a French release.
 */

export interface Language {
  code: string;
  name: string;
  /** ISO 3166 region used for the flag. */
  region: string;
  pattern: RegExp;
}

export const LANGUAGES: readonly Language[] = [
  { code: "en", name: "English", region: "GB", pattern: /\b(?:english|eng)\b/i },
  { code: "fr", name: "French", region: "FR", pattern: /\b(?:french|truefrench|vff|vfq|vfi|vf2|vf|vostfr)\b/i },
  { code: "de", name: "German", region: "DE", pattern: /\b(?:german|deutsch|ger)\b/i },
  { code: "es", name: "Spanish", region: "ES", pattern: /\b(?:spanish|espanol|castellano|latino|esp|spa)\b/i },
  { code: "it", name: "Italian", region: "IT", pattern: /\b(?:italian|ita)\b/i },
  { code: "pt", name: "Portuguese", region: "PT", pattern: /\b(?:portuguese|dublado|pt[ -]?br)\b/i },
  { code: "nl", name: "Dutch", region: "NL", pattern: /\b(?:dutch|flemish)\b/i },
  { code: "sv", name: "Swedish", region: "SE", pattern: /\b(?:swedish|swe)\b/i },
  { code: "da", name: "Danish", region: "DK", pattern: /\bdanish\b/i },
  { code: "no", name: "Norwegian", region: "NO", pattern: /\bnorwegian\b/i },
  { code: "fi", name: "Finnish", region: "FI", pattern: /\bfinnish\b/i },
  { code: "pl", name: "Polish", region: "PL", pattern: /\b(?:polish|pldub|lektor|pol)\b/i },
  { code: "cs", name: "Czech", region: "CZ", pattern: /\b(?:czech|cze)\b/i },
  { code: "hu", name: "Hungarian", region: "HU", pattern: /\b(?:hungarian|hun)\b/i },
  { code: "ro", name: "Romanian", region: "RO", pattern: /\bromanian\b/i },
  { code: "el", name: "Greek", region: "GR", pattern: /\bgreek\b/i },
  { code: "tr", name: "Turkish", region: "TR", pattern: /\b(?:turkish|tur)\b/i },
  { code: "ru", name: "Russian", region: "RU", pattern: /\b(?:russian|rus)\b/i },
  { code: "uk", name: "Ukrainian", region: "UA", pattern: /\b(?:ukrainian|ukr)\b/i },
  { code: "ar", name: "Arabic", region: "SA", pattern: /\barabic\b/i },
  { code: "he", name: "Hebrew", region: "IL", pattern: /\bhebrew\b/i },
  { code: "hi", name: "Hindi", region: "IN", pattern: /\bhindi\b/i },
  { code: "ta", name: "Tamil", region: "IN", pattern: /\btamil\b/i },
  { code: "te", name: "Telugu", region: "IN", pattern: /\btelugu\b/i },
  { code: "ja", name: "Japanese", region: "JP", pattern: /\b(?:japanese|jpn)\b/i },
  { code: "ko", name: "Korean", region: "KR", pattern: /\b(?:korean|kor)\b/i },
  { code: "zh", name: "Chinese", region: "CN", pattern: /\b(?:chinese|mandarin|cantonese|chs|cht)\b/i },
  { code: "th", name: "Thai", region: "TH", pattern: /\bthai\b/i },
  { code: "vi", name: "Vietnamese", region: "VN", pattern: /\bvietnamese\b/i },
];

const BY_CODE = new Map(LANGUAGES.map((language) => [language.code, language]));
const NORDIC = /\bnordic\b/i;
const MULTI = /\b(?:multi(?:[ -]?(?:audio|lang|subs?))?|dual[ -]?audio|dual)\b/i;
/** Where the title ends: year, episode marker, resolution or source tag. */
const TAGS_START =
  /\b(?:(?:19|20)\d{2}|S\d{1,2}(?:E\d{1,3})?|\d{1,2}x\d{2,3}|\d{3,4}p|4k|uhd|web(?:-?dl|rip)?|blu-?ray|bdrip|brrip|hdtv|dvdrip|hdrip|remux)\b/i;

function isLanguageWord(word: string): boolean {
  return MULTI.test(word) || NORDIC.test(word) || LANGUAGES.some((language) => language.pattern.test(word));
}

/** The tag part of a release name: from the first structural tag, plus language words right before it. */
function tagTail(spacedName: string): string {
  const start = spacedName.search(TAGS_START);
  if (start <= 0) return spacedName;
  const words = spacedName.slice(0, start).trim().split(/\s+/);
  let keep = 0;
  while (keep < words.length - 1 && isLanguageWord(words[words.length - 1 - keep] ?? "")) keep++;
  return [...words.slice(words.length - keep), spacedName.slice(start)].join(" ");
}

export function isLanguageCode(value: string): boolean {
  return BY_CODE.has(value);
}

export function languageName(code: string): string {
  return BY_CODE.get(code)?.name ?? code;
}

export function languageFlag(code: string): string {
  const region = BY_CODE.get(code)?.region;
  if (!region) return code.toUpperCase();
  return String.fromCodePoint(...[...region].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** Language codes and the multi-language marker found after the title. */
export function detectLanguages(spacedName: string): { languages: string[]; multi: boolean } {
  const tail = tagTail(spacedName);
  const languages: string[] = [];
  for (const language of LANGUAGES) if (language.pattern.test(tail)) languages.push(language.code);
  if (NORDIC.test(tail))
    for (const code of ["sv", "da", "no", "fi"]) if (!languages.includes(code)) languages.push(code);
  return { languages, multi: MULTI.test(tail) };
}

/**
 * How well a release matches the preferred languages, best first: 1 for the first choice,
 * less for later choices, 0.8 for a multi-language release that might contain it, 0 for none.
 * Untagged releases count as English.
 */
export function languageMatch(
  release: { languages?: string[]; multi?: boolean },
  preferred: readonly string[],
): number {
  const tagged = release.languages ?? [];
  let best = 0;
  preferred.forEach((code, index) => {
    const weight = Math.max(0.4, 1 - index * 0.25);
    let score = 0;
    if (tagged.includes(code)) score = weight;
    else if (code === "en" && (tagged.length === 0 || release.multi)) score = weight;
    else if (release.multi) score = weight * 0.8;
    best = Math.max(best, score);
  });
  return best;
}

/** Flags for a stream title: "🇫🇷 🇬🇧", "🌐 Multi", or nothing for untagged English. */
export function languageBadge(release: { languages?: string[]; multi?: boolean }): string {
  const flags = (release.languages ?? []).slice(0, 4).map(languageFlag);
  if (release.multi) flags.push(flags.length ? "🌐" : "🌐 Multi");
  return flags.join(" ");
}
