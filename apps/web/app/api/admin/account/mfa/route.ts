import { z } from "zod";
import {
  decryptSecret,
  encryptSecret,
  generateTotpSecret,
  totpUri,
  verifyPassword,
  verifyTotp,
} from "@chor-police/database";
import { encryptionKey } from "@/lib/admin/config";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json, readJson } from "@/lib/admin/http";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("setup") }),
  z.object({ action: z.literal("enable"), code: z.string().regex(/^\d{6}$/) }),
  z.object({ action: z.literal("disable"), password: z.string().min(1).max(256), code: z.string().regex(/^\d{6}$/) }),
]);

/** Optional TOTP MFA: setup → enable (prove a code) → disable (password + code). */
export const POST = adminRoute({ mutate: true }, async (req, ctx) => {
  const key = encryptionKey();
  if (!key) return errorJson(503, "mfa_unavailable", { message: "ADMIN_ENCRYPTION_KEY is not configured" });
  const parsed = body.safeParse(await readJson(req, 2048));
  if (!parsed.success) return errorJson(400, "invalid_payload");
  const account = ctx.session.admin;
  const d = parsed.data;

  if (d.action === "setup") {
    if (account.mfaEnabled) return errorJson(409, "mfa_already_enabled");
    const secret = generateTotpSecret();
    await ctx.db.adminAccount.update({
      where: { id: account.id },
      data: { mfaSecret: encryptSecret(secret, key), mfaLastStep: null },
    });
    await ctx.audit({ action: "account.mfa.setup" });
    // The secret is shown once so it can be added to an authenticator app.
    return json({ secret, uri: totpUri(secret, account.email) });
  }

  if (!account.mfaSecret) return errorJson(409, "mfa_not_set_up");
  const step = verifyTotp(decryptSecret(account.mfaSecret, key), d.code);
  if (step === null || (account.mfaLastStep !== null && step <= account.mfaLastStep)) {
    await ctx.audit({ action: `account.mfa.${d.action}`, outcome: "failure", details: { reason: "bad_code" } });
    return errorJson(401, "invalid_code");
  }

  if (d.action === "enable") {
    if (account.mfaEnabled) return errorJson(409, "mfa_already_enabled");
    await ctx.db.adminAccount.update({ where: { id: account.id }, data: { mfaEnabled: true, mfaLastStep: step } });
    await ctx.audit({ action: "account.mfa.enable" });
    return json({ ok: true });
  }

  if (!(await verifyPassword(d.password, account.passwordHash))) {
    await ctx.audit({ action: "account.mfa.disable", outcome: "failure", details: { reason: "bad_password" } });
    return errorJson(401, "invalid_credentials");
  }
  await ctx.db.adminAccount.update({
    where: { id: account.id },
    data: { mfaEnabled: false, mfaSecret: null, mfaLastStep: null },
  });
  await ctx.audit({ action: "account.mfa.disable" });
  return json({ ok: true });
});
