/**
 * Security primitives for the Admin Control Center. Server-only (node:crypto), no native deps.
 *
 *  - Passwords: scrypt (memory-hard), per-password random salt, constant-time compare.
 *  - Session tokens: 256-bit random, only SHA-256 stored.
 *  - CSRF: HMAC of the session token (signed double-submit; nothing extra stored).
 *  - MFA: RFC 6238 TOTP (SHA-1, 6 digits, 30 s), secret encrypted with AES-256-GCM.
 *  - Admin socket tickets: HMAC-SHA256 signed, 60 s expiry, single-use nonce.
 *  - Internal API: bearer derived from the shared secret with domain separation.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";
import type { AdminRole, AdminSocketTicketPayload } from "@chor-police/shared";

// ---- Generic helpers --------------------------------------------------------------------------

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) {
    // Still spend comparable time so length mismatches aren't trivially distinguishable.
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

/** Derive an independent sub-key for one purpose from a shared secret. */
export function deriveKey(secret: string, purpose: string): Buffer {
  return hmac(secret, `chor-police:${purpose}`);
}

// ---- Passwords --------------------------------------------------------------------------------

const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 64, maxmem: 96 * 1024 * 1024 };

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions) {
  return new Promise<Buffer>((resolve, reject) =>
    scryptCb(password.normalize("NFKC"), salt, keylen, opts, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

/** Basic strength policy: length plus at least three character classes. */
export function passwordPolicyError(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH)
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
  if (password.length > PASSWORD_MAX_LENGTH) return "Password is too long";
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(password));
  if (classes.length < 3)
    return "Use at least three of: lower-case, upper-case, digits, symbols";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, keyB64] = parts as [string, string, string, string, string, string];
  const N = Number(n);
  const R = Number(r);
  const P = Number(p);
  if (![N, R, P].every((x) => Number.isInteger(x) && x > 0)) return false;
  const expected = Buffer.from(keyB64, "base64url");
  const key = await scrypt(password, Buffer.from(saltB64, "base64url"), expected.length, {
    N,
    r: R,
    p: P,
    maxmem: SCRYPT.maxmem,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** A precomputed hash used to keep login timing uniform for unknown e-mails. */
let dummyHash: Promise<string> | null = null;
export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword(randomToken(24));
  return dummyHash;
}

// ---- CSRF -------------------------------------------------------------------------------------

/** CSRF token bound to the session token (signed double-submit). */
export function csrfTokenFor(sessionToken: string, secret: string): string {
  return hmac(deriveKey(secret, "csrf"), sessionToken).toString("base64url");
}

// ---- Base32 + TOTP ----------------------------------------------------------------------------

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/=+$/, "").replace(/\s+/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error("invalid base32");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const TOTP_STEP_SEC = 30;

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpAt(secretB32: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", base32Decode(secretB32)).update(counter).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const code =
    ((digest[offset]! & 0x7f) << 24) |
    (digest[offset + 1]! << 16) |
    (digest[offset + 2]! << 8) |
    digest[offset + 3]!;
  return String(code % 1_000_000).padStart(6, "0");
}

/**
 * Returns the matched time step (±1 step drift) or null. Callers must reject steps
 * ≤ the last accepted one to prevent replay.
 */
export function verifyTotp(secretB32: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 1000 / TOTP_STEP_SEC);
  for (const step of [current, current - 1, current + 1]) {
    if (safeEqual(totpAt(secretB32, step), code)) return step;
  }
  return null;
}

export function totpUri(secretB32: string, account: string, issuer = "Chor Police Admin"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${TOTP_STEP_SEC}`;
}

// ---- Symmetric encryption (MFA secrets at rest) ----------------------------------------------

export function encryptSecret(plain: string, key: string): string {
  const k = deriveKey(key, "mfa-secret-v1");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), ct].map((x) => (typeof x === "string" ? x : x.toString("base64url"))).join(".");
}

export function decryptSecret(sealed: string, key: string): string {
  const [v, iv, tag, ct] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("unsupported secret format");
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(key, "mfa-secret-v1"), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}

// ---- Admin socket tickets ---------------------------------------------------------------------

export const ADMIN_TICKET_TTL_MS = 60_000;

export function signAdminTicket(
  payload: Omit<AdminSocketTicketPayload, "exp" | "n">,
  secret: string,
  now = Date.now(),
): string {
  const full: AdminSocketTicketPayload = { ...payload, exp: now + ADMIN_TICKET_TTL_MS, n: randomToken(12) };
  const body = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const sig = hmac(deriveKey(secret, "admin-socket-ticket-v1"), body).toString("base64url");
  return `${body}.${sig}`;
}

export function verifyAdminTicket(
  ticket: unknown,
  secret: string,
  now = Date.now(),
): AdminSocketTicketPayload | null {
  if (typeof ticket !== "string" || ticket.length > 2048) return null;
  const [body, sig] = ticket.split(".");
  if (!body || !sig) return null;
  const expected = hmac(deriveKey(secret, "admin-socket-ticket-v1"), body).toString("base64url");
  if (!safeEqual(sig, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as AdminSocketTicketPayload;
    if (typeof p.sid !== "string" || typeof p.aid !== "string" || typeof p.n !== "string") return null;
    if (typeof p.exp !== "number" || p.exp < now || p.exp > now + ADMIN_TICKET_TTL_MS * 2) return null;
    if (!["SUPER_ADMIN", "ADMIN", "MODERATOR", "ANALYST"].includes(p.role as AdminRole)) return null;
    return p;
  } catch {
    return null;
  }
}

// ---- Internal service API ---------------------------------------------------------------------

export function internalApiToken(secret: string): string {
  return deriveKey(secret, "internal-api-v1").toString("base64url");
}

export function verifyInternalAuth(header: string | undefined | null, secret: string): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  return safeEqual(header.slice(7), internalApiToken(secret));
}

// ---- Privacy helpers --------------------------------------------------------------------------

/** IPv4 → a.b.c.0, IPv6 → first three hextets. Enough for security review, not to identify. */
export function maskIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v4 = ip.replace(/^::ffff:/, "");
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v4)) return v4.split(".").slice(0, 3).join(".") + ".0";
  if (ip.includes(":")) {
    const head = ip.split("::")[0]!.split(":").filter(Boolean).slice(0, 3);
    return `${head.join(":")}::/48`;
  }
  return null;
}
