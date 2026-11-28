import { z } from "zod";
import { decryptSecret, markSessionMfaVerified, recordLoginFailure, verifyTotp } from "@chor-police/database";
import { encryptionKey } from "@/lib/admin/config";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json, readJson } from "@/lib/admin/http";
import { limiter } from "@/lib/admin/rate-limit";

const body = z.object({ code: z.string().regex(/^\d{6}$/) });

/** Second login step for accounts with TOTP enabled. */
export const POST = adminRoute({ mutate: true, allowMfaPending: true }, async (req, ctx) => {
  if (ctx.session.mfaVerified) return json({ ok: true });
  if (!limiter("mfa", 5, 1 / 30).take(ctx.session.id)) return errorJson(429, "too_many_attempts");
  const parsed = body.safeParse(await readJson(req, 1024));
  if (!parsed.success) return errorJson(400, "invalid_payload");

  const key = encryptionKey();
  const account = ctx.session.admin;
  if (!key || !account.mfaEnabled || !account.mfaSecret) return errorJson(503, "mfa_unavailable");

  const step = verifyTotp(decryptSecret(account.mfaSecret, key), parsed.data.code);
  if (step === null || (account.mfaLastStep !== null && step <= account.mfaLastStep)) {
    await recordLoginFailure(ctx.db, account);
    await ctx.audit({ action: "auth.mfa", outcome: "failure" });
    return errorJson(401, "invalid_code");
  }
  await markSessionMfaVerified(ctx.db, ctx.session.id, account.id, step);
  await ctx.audit({ action: "auth.mfa", outcome: "success" });
  return json({ ok: true });
});
