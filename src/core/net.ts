import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Where the server may send requests. User-supplied addresses (indexers, feeds, NZB links) can be
 * held to public destinations with `PRIVATE_URLS=block`, so a configuration cannot point a public
 * instance at its own private network. The image proxy always applies this check.
 */

/** Loopback, private, link-local, carrier-grade NAT, benchmark, multicast and reserved addresses. */
export function isPrivateAddress(ip: string): boolean {
  const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  const v4 = mapped?.[1] ?? (isIP(ip) === 4 ? ip : undefined);
  if (v4) {
    const [a = 0, b = 0] = v4.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (isIP(ip) !== 6) return true;
  const v6 = ip.toLowerCase();
  return v6 === "::" || v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6) || /^ff/.test(v6);
}

type HostResolver = (host: string) => Promise<string[]>;
const systemResolver: HostResolver = async (host) =>
  (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address);
let resolveHost: HostResolver = systemResolver;

/** Test hook: replace DNS resolution (omit to restore the system resolver). */
export function setHostResolverForTests(resolver?: HostResolver): void {
  resolveHost = resolver ?? systemResolver;
}

/** The host resolves only to public addresses (checked again on every redirect by callers). */
export async function resolvesPublic(host: string): Promise<boolean> {
  const bare = host.replace(/^\[|\]$/g, "");
  if (!bare || bare === "localhost" || bare.endsWith(".localhost")) return false;
  if (isIP(bare)) return !isPrivateAddress(bare);
  try {
    const addresses = await resolveHost(bare);
    return addresses.length > 0 && addresses.every((address) => !isPrivateAddress(address));
  } catch {
    return false;
  }
}

export type PrivateUrlPolicy = "allow" | "block";

let policy: PrivateUrlPolicy = "allow";

export function privateUrlPolicyFromEnv(value = process.env.PRIVATE_URLS): PrivateUrlPolicy {
  return value?.trim().toLowerCase() === "block" ? "block" : "allow";
}

export function setPrivateUrlPolicy(value: PrivateUrlPolicy): void {
  policy = value;
}

export function privateUrlPolicy(): PrivateUrlPolicy {
  return policy;
}

/**
 * Origins the operator configured in env (their own Prowlarr, indexers, feeds), as `host[:port]`:
 * always allowed. Only that exact host and port — not every port on the host.
 */
let trustedHosts = new Set<string>();

export function setTrustedHosts(hosts: Iterable<string>): void {
  trustedHosts = new Set([...hosts].map((host) => host.toLowerCase()).filter(Boolean));
}

/** A request to `url` is allowed under the current policy. */
export async function destinationAllowed(url: URL): Promise<boolean> {
  if (policy === "allow" || trustedHosts.has(url.host.toLowerCase())) return true;
  return resolvesPublic(url.hostname);
}

export class PrivateDestinationError extends Error {
  constructor(host: string) {
    super(`Refusing to contact a private address (${host}); this server sets PRIVATE_URLS=block`);
    this.name = "PrivateDestinationError";
  }
}
