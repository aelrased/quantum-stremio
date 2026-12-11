const nextByKey = new Map<string, number>();

/** Simple per-account pacer: serialises the start of requests. */
export async function pace(key: string, intervalMs: number): Promise<void> {
  const now = Date.now();
  const next = nextByKey.get(key) ?? 0;
  const wait = Math.max(0, next - now);
  nextByKey.set(key, Math.max(now, next) + intervalMs);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

export function resetPacersForTests(): void {
  nextByKey.clear();
}
