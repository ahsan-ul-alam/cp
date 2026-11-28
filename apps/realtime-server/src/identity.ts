import { randomBytes } from "node:crypto";
import { hashToken, tokenMatches } from "@chor-police/database";
import type { Persistence } from "./persistence";

export interface Identity {
  guestId: string;
  /** Only set when a new identity was issued during this handshake. */
  issuedToken: string | null;
}

const GUEST_ID_RE = /^g_[A-Za-z0-9_-]{16,40}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{40,64}$/;

/**
 * Guest identities: an opaque id plus a 256-bit secret token held by the browser.
 * The server keeps only SHA-256(token). A valid (id, token) pair re-claims the same seat
 * after a reload or network drop; anything else gets a brand-new identity.
 */
export class IdentityStore {
  private hashes = new Map<string, string>();

  constructor(private readonly persistence: Persistence) {}

  /**
   * @param mayIssue consulted only when a NEW identity would be created (rate limit);
   *                 returning false makes authenticate resolve to null.
   */
  async authenticate(
    auth: unknown,
    mayIssue: () => boolean = () => true,
  ): Promise<Identity | null> {
    const a = (auth ?? {}) as { guestId?: unknown; token?: unknown };
    if (
      typeof a.guestId === "string" &&
      typeof a.token === "string" &&
      GUEST_ID_RE.test(a.guestId) &&
      TOKEN_RE.test(a.token)
    ) {
      let hash = this.hashes.get(a.guestId) ?? null;
      if (hash === null) {
        hash = await this.persistence.findGuestTokenHash(a.guestId);
        if (hash) this.remember(a.guestId, hash);
      }
      if (hash && tokenMatches(a.token, hash)) return { guestId: a.guestId, issuedToken: null };
    }
    if (!mayIssue()) return null;
    return this.issue();
  }

  /** Bounded in-memory cache (oldest entries evicted; the database remains the source of truth). */
  private remember(guestId: string, hash: string): void {
    this.hashes.delete(guestId);
    this.hashes.set(guestId, hash);
    if (this.hashes.size > 200_000) {
      const oldest = this.hashes.keys().next().value;
      if (oldest !== undefined) this.hashes.delete(oldest);
    }
  }

  private async issue(): Promise<Identity> {
    const guestId = `g_${randomBytes(18).toString("base64url")}`;
    const token = randomBytes(32).toString("base64url");
    const hash = hashToken(token);
    this.remember(guestId, hash);
    await this.persistence.saveGuest(guestId, hash);
    return { guestId, issuedToken: token };
  }
}
