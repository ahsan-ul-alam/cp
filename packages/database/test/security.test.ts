import { describe, expect, it } from "vitest";
import {
  ADMIN_TICKET_TTL_MS,
  base32Decode,
  base32Encode,
  csrfTokenFor,
  decryptSecret,
  encryptSecret,
  hashPassword,
  internalApiToken,
  maskIp,
  passwordPolicyError,
  signAdminTicket,
  totpAt,
  verifyAdminTicket,
  verifyInternalAuth,
  verifyPassword,
  verifyTotp,
} from "../src/security";

const SECRET = "x".repeat(40);

describe("password hashing", () => {
  it("hashes with scrypt and a random salt, and verifies", async () => {
    const a = await hashPassword("Correct-Horse-42");
    const b = await hashPassword("Correct-Horse-42");
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword("Correct-Horse-42", a)).toBe(true);
    expect(await verifyPassword("correct-horse-42", a)).toBe(false);
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
  });

  it("enforces a strength policy", () => {
    expect(passwordPolicyError("short")).toMatch(/12/);
    expect(passwordPolicyError("alllowercaseletters")).toMatch(/three/);
    expect(passwordPolicyError("Long-enough-1")).toBeNull();
  });
});

describe("TOTP (RFC 6238)", () => {
  // RFC 6238 Appendix B: ASCII secret "12345678901234567890", SHA-1, T=59 → 94287082 (8 digits).
  const secret = base32Encode(Buffer.from("12345678901234567890"));

  it("matches the RFC test vector (6-digit truncation)", () => {
    expect(secret).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(totpAt(secret, Math.floor(59 / 30))).toBe("287082");
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe("081804");
  });

  it("accepts ±1 step drift and returns the matched step; rejects others", () => {
    const now = 1_700_000_000_000;
    const step = Math.floor(now / 30_000);
    expect(verifyTotp(secret, totpAt(secret, step), now)).toBe(step);
    expect(verifyTotp(secret, totpAt(secret, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(secret, totpAt(secret, step + 3), now)).toBeNull();
    expect(verifyTotp(secret, "12345", now)).toBeNull();
  });

  it("round-trips base32", () => {
    const buf = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(base32Decode(base32Encode(buf))).toEqual(buf);
  });
});

describe("secret encryption", () => {
  it("encrypts with AES-GCM and detects tampering", () => {
    const sealed = encryptSecret("JBSWY3DPEHPK3PXP", SECRET);
    expect(sealed).not.toContain("JBSWY3DP");
    expect(decryptSecret(sealed, SECRET)).toBe("JBSWY3DPEHPK3PXP");
    expect(() => decryptSecret(sealed, "y".repeat(40))).toThrow();
    const parts = sealed.split(".");
    parts[3] = parts[3]!.slice(0, -2) + (parts[3]!.endsWith("A") ? "BB" : "AA");
    expect(() => decryptSecret(parts.join("."), SECRET)).toThrow();
  });
});

describe("admin socket tickets", () => {
  const now = 1_700_000_000_000;
  const t = signAdminTicket({ sid: "s1", aid: "a1", role: "ANALYST" }, SECRET, now);

  it("verifies a fresh ticket", () => {
    expect(verifyAdminTicket(t, SECRET, now + 1000)).toMatchObject({ sid: "s1", aid: "a1", role: "ANALYST" });
  });

  it("rejects expired, forged, tampered and wrong-secret tickets", () => {
    expect(verifyAdminTicket(t, SECRET, now + ADMIN_TICKET_TTL_MS + 1)).toBeNull();
    expect(verifyAdminTicket(t, "z".repeat(40), now)).toBeNull();
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), role: "SUPER_ADMIN" })).toString("base64url");
    expect(verifyAdminTicket(`${forged}.${sig}`, SECRET, now)).toBeNull();
    expect(verifyAdminTicket("garbage", SECRET, now)).toBeNull();
    expect(verifyAdminTicket(undefined, SECRET, now)).toBeNull();
  });
});

describe("internal API auth & CSRF", () => {
  it("derives distinct keys per purpose", () => {
    const bearer = internalApiToken(SECRET);
    expect(verifyInternalAuth(`Bearer ${bearer}`, SECRET)).toBe(true);
    expect(verifyInternalAuth(`Bearer ${bearer}x`, SECRET)).toBe(false);
    expect(verifyInternalAuth(SECRET, SECRET)).toBe(false);
    expect(verifyInternalAuth(null, SECRET)).toBe(false);
    expect(csrfTokenFor("session-token", SECRET)).not.toBe(bearer);
    expect(csrfTokenFor("session-token", SECRET)).toBe(csrfTokenFor("session-token", SECRET));
    expect(csrfTokenFor("other-token", SECRET)).not.toBe(csrfTokenFor("session-token", SECRET));
  });
});

describe("maskIp", () => {
  it("keeps only the network part", () => {
    expect(maskIp("203.0.113.77")).toBe("203.0.113.0");
    expect(maskIp("::ffff:198.51.100.9")).toBe("198.51.100.0");
    expect(maskIp("2001:db8:abcd:12::1")).toBe("2001:db8:abcd::/48");
    expect(maskIp(null)).toBeNull();
    expect(maskIp("unknown")).toBeNull();
  });
});
