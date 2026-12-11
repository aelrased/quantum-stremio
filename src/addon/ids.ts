import { packId, unpackId } from "../core/tokens.js";
import { parseReleaseName } from "../core/title.js";
import type { Candidate } from "../core/types.js";

export interface ParsedStremioId {
  baseId: string;
  season?: number;
  episode?: number;
}

export function parseStremioId(id: string): ParsedStremioId {
  if (id.startsWith("quantum:")) return { baseId: id };
  const parts = id.split(":");
  const baseId = parts[0] ?? id;
  const season = parts[1] !== undefined ? Number(parts[1]) : undefined;
  const episode = parts[2] !== undefined ? Number(parts[2]) : undefined;
  return {
    baseId,
    ...(Number.isFinite(season) ? { season } : {}),
    ...(Number.isFinite(episode) ? { episode } : {}),
  };
}

export function isAdultId(id: string): boolean {
  return (
    id.startsWith("quantum:a:") ||
    id.startsWith("quantum:s:") ||
    id.startsWith("quantum:w:") ||
    id.startsWith("quantum:r:")
  );
}

export interface PackedRelease {
  h?: string;
  m?: string;
  t: string;
  l?: string;
  sz?: number;
  sd?: number;
  a?: 1;
  y?: number;
  p?: string;
  g?: string;
}

export function packReleaseMeta(candidate: Candidate): string {
  const payload: PackedRelease = {
    t: candidate.title,
    ...(candidate.infoHash ? { h: candidate.infoHash } : {}),
    ...(candidate.magnet ? { m: candidate.magnet } : {}),
    ...(candidate.sourceLabel ? { l: candidate.sourceLabel } : {}),
    ...(candidate.size ? { sz: candidate.size } : {}),
    ...(candidate.seeders !== undefined ? { sd: candidate.seeders } : {}),
    ...(candidate.adult ? { a: 1 } : {}),
    ...(candidate.year ? { y: candidate.year } : {}),
    ...(candidate.poster ? { p: candidate.poster } : {}),
    ...(candidate.parsed.group ? { g: candidate.parsed.group } : {}),
  };
  return `quantum:r:${packId(payload)}`;
}

export function unpackReleaseMeta(id: string): Candidate | undefined {
  if (!id.startsWith("quantum:r:")) return undefined;
  const payload = unpackId<PackedRelease>(id.slice("quantum:r:".length));
  if (!payload?.t) return undefined;
  const parsed = parseReleaseName(payload.t);
  return {
    key: payload.h ? `t:${payload.h}` : `t:packed:${payload.t}`,
    title: payload.t,
    parsed: { ...parsed, ...(payload.a ? { adult: true } : {}) },
    protocol: "torrent",
    sourceId: "packed",
    sourceLabel: payload.l ?? "Quantum",
    ...(payload.h ? { infoHash: payload.h } : {}),
    ...(payload.m ? { magnet: payload.m } : {}),
    ...(payload.sz ? { size: payload.sz } : {}),
    ...(payload.sd !== undefined ? { seeders: payload.sd } : {}),
    ...(payload.a ? { adult: true } : {}),
    ...(payload.y ? { year: payload.y } : {}),
    ...(payload.p ? { poster: payload.p } : {}),
  };
}
