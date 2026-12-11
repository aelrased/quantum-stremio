import { createHash } from "node:crypto";
import type { Logger } from "./types.js";

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;

function levelFromEnv(): Level {
  const raw = (process.env.LOG_LEVEL ?? "info").toLowerCase();
  return raw in LEVELS ? (raw as Level) : "info";
}

class ConsoleLogger implements Logger {
  constructor(
    private readonly bindings: Record<string, unknown>,
    private readonly min: number,
  ) {}

  private write(level: Level, obj: unknown, msg?: string): void {
    if (LEVELS[level] < this.min) return;
    const line = {
      level,
      time: new Date().toISOString(),
      ...this.bindings,
      ...(obj && typeof obj === "object" ? obj : { detail: obj }),
      ...(msg ? { msg } : {}),
    };
    const text = JSON.stringify(line);
    if (level === "error") console.error(text);
    else console.log(text);
  }

  debug(obj: unknown, msg?: string): void {
    this.write("debug", obj, msg);
  }
  info(obj: unknown, msg?: string): void {
    this.write("info", obj, msg);
  }
  warn(obj: unknown, msg?: string): void {
    this.write("warn", obj, msg);
  }
  error(obj: unknown, msg?: string): void {
    this.write("error", obj, msg);
  }
  child(bindings: Record<string, unknown>): Logger {
    return new ConsoleLogger({ ...this.bindings, ...bindings }, this.min);
  }
}

export function createLogger(bindings: Record<string, unknown> = {}): Logger {
  return new ConsoleLogger(bindings, LEVELS[levelFromEnv()]);
}

/** Short, non-reversible fingerprint for logs (never log API keys). */
export function keyFingerprint(key: string | undefined): string | undefined {
  if (!key) return undefined;
  return createHash("sha256").update(key).digest("hex").slice(0, 8);
}

/** Mask a secret for the configure page. */
export function keyHint(key: string | undefined): string | undefined {
  if (!key) return undefined;
  if (key.length <= 8) return "••••";
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}
