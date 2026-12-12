import { createHash } from "node:crypto";

/**
 * Simple per-account pacer: serialises the start of requests. Accounts are keyed by a hash of
 * the key (raw debrid keys are never kept in memory longer than the request), and entries whose
 * slot has passed are pruned so the map can't grow without bound.
 */
const nextByKey = new Map<string, number>();
const MAX_ENTRIES = 5_000;

function prune(now: number): void {
  for (const [key, next] of nextByKey) if (next <= now) nextByKey.delete(key);
  // Still too many busy accounts: drop the oldest slots rather than grow.
  while (nextByKey.size > MAX_ENTRIES) {
    const oldest = nextByKey.keys().next().value;
    if (oldest === undefined) break;
    nextByKey.delete(oldest);
  }
}

export async function pace(key: string, intervalMs: number): Promise<void> {
  const id = createHash("sha256").update(key).digest("base64url").slice(0, 22);
  const now = Date.now();
  if (nextByKey.size >= MAX_ENTRIES) prune(now);
  const next = nextByKey.get(id) ?? 0;
  const wait = Math.max(0, next - now);
  nextByKey.set(id, Math.max(now, next) + intervalMs);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

/** Number of tracked accounts (tests). */
export function pacerSizeForTests(): number {
  return nextByKey.size;
}

export function resetPacersForTests(): void {
  nextByKey.clear();
}
