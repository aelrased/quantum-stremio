import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Optional update-in-place profiles (ADR 0004).
 *
 * Normally the configuration lives entirely in the addon URL, so changing a setting creates a new
 * link the visitor has to reinstall in Stremio. A profile is an opt-in alternative: the URL
 * carries only a random `p_<id>` segment and the configuration is stored on the server, sealed
 * with the same AES-256-GCM secret as encrypted links (keys are never stored in plaintext).
 * Saving new settings in Configure updates the stored document in place, so the installed link
 * keeps working.
 */

export interface ProfileRecord {
  /** Sealed config document (see sealConfig/openSealedConfig). */
  sealed: string;
  updatedAt: number;
}

const SEGMENT = /^p_[A-Za-z0-9_-]{16,64}$/;

let store: Record<string, ProfileRecord> | undefined;
let loadedFrom: string | undefined;

function profileFile(): string {
  return (
    process.env.PROFILE_FILE ??
    join(dirname(process.env.FILE_INDEX_FILE ?? ".quantum-file-index.json"), "quantum-profiles.json")
  );
}

export function isProfileSegment(segment: string): boolean {
  return SEGMENT.test(segment);
}

function load(): Record<string, ProfileRecord> {
  const file = profileFile();
  if (store && loadedFrom === file) return store;
  loadedFrom = file;
  store = {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    if (raw && typeof raw === "object") {
      for (const [key, value] of Object.entries(raw)) {
        if (!isProfileSegment(key) || !value || typeof value !== "object") continue;
        const record = value as { sealed?: unknown; updatedAt?: unknown };
        if (typeof record.sealed !== "string") continue;
        store[key] = { sealed: record.sealed, updatedAt: Number(record.updatedAt) || 0 };
      }
    }
  } catch {
    // Missing or unreadable file: start empty; saves recreate it.
  }
  return store;
}

function persist(): void {
  const file = profileFile();
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(load()), { mode: 0o600 });
  renameSync(tmp, file);
}

/** The sealed config document for a profile segment, if it exists. */
export function profileSealed(segment: string): string | undefined {
  if (!isProfileSegment(segment)) return undefined;
  return load()[segment]?.sealed;
}

export function newProfileSegment(): string {
  return `p_${randomBytes(12).toString("base64url")}`;
}

/** Create or replace a profile's sealed configuration. */
export function saveProfile(segment: string, sealed: string): void {
  if (!isProfileSegment(segment)) throw new Error("Invalid profile id");
  load()[segment] = { sealed, updatedAt: Date.now() };
  persist();
}

export function deleteProfile(segment: string): boolean {
  const profiles = load();
  if (!(segment in profiles)) return false;
  delete profiles[segment];
  persist();
  return true;
}

/** Test hook: forget the in-memory copy so the file is re-read. */
export function resetProfilesCache(): void {
  store = undefined;
  loadedFrom = undefined;
}
