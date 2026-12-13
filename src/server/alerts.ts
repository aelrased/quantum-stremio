import type { HttpClient } from "../core/http.js";
import type { Logger } from "../core/types.js";

/**
 * Operator alerts: a POST to `ALERT_WEBHOOK_URL` when something changes — a public search source
 * goes down or comes back, index sources start or stop failing, or the refresh itself breaks or
 * recovers. Only changes are sent, never a
 * repeat of the same state, so a dead source produces one message, not one per refresh.
 *
 * The body works with Discord (`content`), Slack and most chat webhooks (`text`), and carries
 * the structured details too. It names sources and short error reasons only: no user data, no
 * addresses, no keys.
 */

export interface AlertEvent {
  /** "source_down", "source_recovered", "index_failing", "index_recovered", "index_error". */
  event: string;
  text: string;
  items: string[];
}

export interface Alerter {
  send(event: AlertEvent): Promise<void>;
}

export function alertWebhookFromEnv(value = process.env.ALERT_WEBHOOK_URL): string | undefined {
  const url = value?.trim();
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function createAlerter(url: string, http: HttpClient, logger: Logger, instance: string): Alerter {
  return {
    async send(event) {
      const text = `Quantum (${instance}): ${event.text}`;
      try {
        await http.raw(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text, content: text, event: event.event, items: event.items, instance }),
          timeoutMs: 10_000,
          retries: 1,
          throwOnError: false,
        });
      } catch (error) {
        logger.warn({ err: String(error) }, "alert webhook failed");
      }
    },
  };
}

/** Remembers which names were failing last time and reports only what changed. */
export class ChangeTracker {
  private failing = new Set<string>();

  update(now: Iterable<string>): { down: string[]; up: string[] } {
    const next = new Set(now);
    const down = [...next].filter((name) => !this.failing.has(name)).sort();
    const up = [...this.failing].filter((name) => !next.has(name)).sort();
    this.failing = next;
    return { down, up };
  }
}

/** Public sources that are failing right now: enough recent requests, most of them errors. */
export function failingSources(
  health: Array<{ id: string; recentRequests: number; recentErrorRate: number }>,
  minRequests = 5,
): string[] {
  return health.filter((s) => s.recentRequests >= minRequests && s.recentErrorRate >= 0.5).map((s) => s.id);
}

/** Index sources that failed outright in the last refresh (an error and nothing found). */
export function failingIndexSources(sources: Array<{ name: string; found: number; errors: number }>): string[] {
  return sources.filter((s) => s.errors > 0 && s.found === 0).map((s) => s.name);
}

export function sourceEvents(change: { down: string[]; up: string[] }): AlertEvent[] {
  const events: AlertEvent[] = [];
  if (change.down.length) {
    events.push({
      event: "source_down",
      text: `search source${change.down.length === 1 ? "" : "s"} down: ${change.down.join(", ")}`,
      items: change.down,
    });
  }
  if (change.up.length) {
    events.push({
      event: "source_recovered",
      text: `search source${change.up.length === 1 ? "" : "s"} recovered: ${change.up.join(", ")}`,
      items: change.up,
    });
  }
  return events;
}

export function indexEvents(change: { down: string[]; up: string[] }): AlertEvent[] {
  const events: AlertEvent[] = [];
  if (change.down.length) {
    events.push({
      event: "index_failing",
      text: `index refresh: ${change.down.length} source${change.down.length === 1 ? "" : "s"} failing (${change.down.slice(0, 10).join(", ")}${change.down.length > 10 ? ", …" : ""})`,
      items: change.down,
    });
  }
  if (change.up.length) {
    events.push({
      event: "index_recovered",
      text: `index refresh: working again: ${change.up.slice(0, 10).join(", ")}${change.up.length > 10 ? ", …" : ""}`,
      items: change.up,
    });
  }
  return events;
}
