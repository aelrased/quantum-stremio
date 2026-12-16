/**
 * Adult release detection: recognises the studio and the common tags in a release name
 * ("Brazzers.Exxtra.25.02.11.Melissa.Stratton.Anal.1080p.mp4") so catalogs, detail pages and
 * search rows show real genres and descriptions instead of a bare filename.
 */

const STUDIOS: Array<[string, string]> = [
  ["Brazzers", "Brazzers"],
  ["Reality Kings", "Reality Kings"],
  ["Naughty America", "Naughty America"],
  ["Bang Bros", "Bang Bros"],
  ["Team Skeet", "Team Skeet"],
  ["Blacked", "Blacked"],
  ["Tushy", "Tushy"],
  ["Vixen", "Vixen"],
  ["Evil Angel", "Evil Angel"],
  ["Digital Playground", "Digital Playground"],
  ["Pure Taboo", "Pure Taboo"],
  ["Adult Time", "Adult Time"],
  ["Mofos", "Mofos"],
  ["Nubiles", "Nubiles"],
  ["OnlyFans", "OnlyFans"],
  ["Only Fans", "OnlyFans"],
  ["Fansly", "Fansly"],
  ["FanCentro", "FanCentro"],
  ["Fan Centro", "FanCentro"],
  ["ManyVids", "ManyVids"],
  ["Many Vids", "ManyVids"],
  ["LoyalFans", "LoyalFans"],
  ["Loyal Fans", "LoyalFans"],
  ["JustForFans", "JustForFans"],
  ["Just For Fans", "JustForFans"],
  ["Clips4Sale", "Clips4Sale"],
  ["Clips 4 Sale", "Clips4Sale"],
  ["AVN Stars", "AVN Stars"],
  ["AVNStars", "AVN Stars"],
  ["Chaturbate", "Chaturbate"],
  ["Stripchat", "Stripchat"],
  ["CamSoda", "CamSoda"],
  ["Cam Soda", "CamSoda"],
  ["MyFreeCams", "MyFreeCams"],
  ["My Free Cams", "MyFreeCams"],
  ["LiveJasmin", "LiveJasmin"],
  ["Live Jasmin", "LiveJasmin"],
  ["SexLikeReal", "SexLikeReal"],
  ["Sex Like Real", "SexLikeReal"],
  ["MetArt", "MetArt"],
  ["Met Art", "MetArt"],
  ["Hegre", "Hegre"],
  ["SexArt", "SexArt"],
  ["Sex Art", "SexArt"],
  ["Wow Girls", "Wow Girls"],
  ["WowGirls", "Wow Girls"],
  ["LetsDoeIt", "LetsDoeIt"],
  ["Lets Doe It", "LetsDoeIt"],
  ["Dorcel", "Dorcel"],
  ["Sweet Sinner", "Sweet Sinner"],
  ["Wicked", "Wicked"],
  ["Penthouse", "Penthouse"],
  ["Hustler", "Hustler"],
  ["Jules Jordan", "Jules Jordan"],
  ["Bellesa", "Bellesa"],
  ["Slayed", "Slayed"],
  ["MILFY", "MILFY"],
  ["FamilyStrokes", "Family Strokes"],
  ["Family Strokes", "Family Strokes"],
  ["PassionHD", "Passion HD"],
  ["Passion HD", "Passion HD"],
];

const TAGS: Array<[string, string]> = [
  ["Amateur", "Amateur"],
  ["Anal", "Anal"],
  ["Asian", "Asian"],
  ["BBW", "BBW"],
  ["BDSM", "BDSM"],
  ["Big Tits", "Big Tits"],
  ["Blonde", "Blonde"],
  ["Brunette", "Brunette"],
  ["Cosplay", "Cosplay"],
  ["Creampie", "Creampie"],
  ["Ebony", "Ebony"],
  ["Fetish", "Fetish"],
  ["Gangbang", "Gangbang"],
  ["Interracial", "Interracial"],
  ["Latina", "Latina"],
  ["Lesbian", "Lesbian"],
  ["MILF", "MILF"],
  ["POV", "POV"],
  ["Squirt", "Squirt"],
  ["Threesome", "Threesome"],
  ["Vintage", "Vintage"],
  ["VR", "VR"],
  ["Behind the Scenes", "Behind the Scenes"],
  ["BTS", "Behind the Scenes"],
  ["Vlog", "Vlog"],
  ["Vlogging", "Vlog"],
  ["Tender", "Tender"],
  ["Romantic", "Romantic"],
  ["Passionate", "Passionate"],
  ["Intimate", "Intimate"],
  ["Softcore", "Softcore"],
  ["Big Ass", "Big Ass"],
  ["Compilation", "Compilation"],
  ["Casting", "Casting"],
  ["Deepthroat", "Deepthroat"],
  ["Feet", "Feet"],
  ["Footjob", "Feet"],
  ["Hairy", "Hairy"],
  ["Handjob", "Handjob"],
  ["Homemade", "Homemade"],
  ["Lingerie", "Lingerie"],
  ["Massage", "Massage"],
  ["Natural", "Natural"],
  ["Office", "Office"],
  ["Outdoor", "Outdoor"],
  ["Petite", "Petite"],
  ["Public", "Public"],
  ["Redhead", "Redhead"],
  ["Solo", "Solo"],
  ["Stockings", "Stockings"],
  ["Webcam", "Webcam"],
  ["Camgirl", "Webcam"],
];

function escapeRegExp(token: string): string {
  return token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-token match allowing release separators between words ("Big Tits" ≈ "Big.Tits"). */
export function titleHasPhrase(title: string, phrase: string): boolean {
  const tokens = phrase
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(escapeRegExp);
  if (!tokens.length) return false;
  return new RegExp(`\\b${tokens.join("[\\s._-]*")}\\b`, "i").test(title);
}

export interface AdultDetection {
  studio?: string;
  tags: string[];
}

export function detectAdultRelease(title: string): AdultDetection {
  const studio = STUDIOS.find(([phrase]) => titleHasPhrase(title, phrase))?.[1];
  const tags = TAGS.filter(([phrase]) => titleHasPhrase(title, phrase)).map(([, tag]) => tag);
  return { ...(studio ? { studio } : {}), tags };
}

/** "Brazzers · Anal · MILF" — the tags/studio line shared by catalog and detail pages. */
export function adultTagLine(detection: AdultDetection): string {
  return [detection.studio, ...detection.tags].filter(Boolean).join(" · ");
}

/** Canonical spelling for a site-provided tag ("big tits" → "Big Tits", "brazzers" → "Brazzers"). */
export function canonicalAdultTag(raw: string): string | undefined {
  const cleaned = raw.trim().replace(/\s+/g, " ").toLowerCase();
  if (cleaned.length < 2 || cleaned.length > 24) return undefined;
  const studio = STUDIOS.find(([phrase]) => titleHasPhrase(cleaned, phrase));
  if (studio) return studio[1];
  const tag = TAGS.find(([phrase]) => titleHasPhrase(cleaned, phrase));
  return tag ? tag[1] : cleaned;
}
