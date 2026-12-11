import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const VERSION = "q1";

function resolveSecret(): Buffer {
  const env = process.env.SECRET ?? process.env.QUANTUM_SECRET;
  if (env && env.length >= 16) return createHash("sha256").update(env).digest();
  const file = resolve(process.env.SECRET_FILE ?? ".quantum-secret");
  try {
    if (existsSync(file)) {
      const existing = readFileSync(file, "utf8").trim();
      if (existing.length >= 32) return createHash("sha256").update(existing).digest();
    }
    const generated = randomBytes(32).toString("hex");
    writeFileSync(file, generated, { mode: 0o600 });
    return createHash("sha256").update(generated).digest();
  } catch {
    // Read-only filesystem (some serverless runtimes): fall back to a process-
    // scoped secret. Tokens stay valid for the lifetime of this process.
    return randomBytes(32);
  }
}

let cachedSecret: Buffer | undefined;

function secret(): Buffer {
  cachedSecret ??= resolveSecret();
  return cachedSecret;
}

/** For tests. */
export function resetSecretForTests(value?: string): void {
  cachedSecret = value ? createHash("sha256").update(value).digest() : undefined;
}

export function seal(payload: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret(), iv);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION}.${Buffer.concat([iv, tag, encrypted]).toString("base64url")}`;
}

export function open<T>(token: string): T {
  const [version, body] = token.split(".", 2);
  if (version !== VERSION || !body) throw new Error("Invalid token");
  const raw = Buffer.from(body, "base64url");
  if (raw.length < 29) throw new Error("Invalid token");
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const encrypted = raw.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", secret(), iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  return JSON.parse(plaintext) as T;
}

/** Encode a small object for a data-carrying id (unsigned, readable). */
export function packId(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function unpackId<T>(value: string): T | undefined {
  try {
    return JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as T;
  } catch {
    return undefined;
  }
}

export function shortHash(value: string, length = 12): string {
  return createHash("sha256").update(value).digest("hex").slice(0, length);
}
