/**
 * Admin provisioning CLI — the authorized way to create the first Super Admin (there is no public
 * registration) and to recover access.
 *
 *   npm run admin -w @chor-police/database -- <command> [options]
 *
 * Commands
 *   create          --email <e> --name <display name> --role SUPER_ADMIN|ADMIN|MODERATOR|ANALYST
 *   list
 *   set-role        --email <e> --role <role>
 *   disable         --email <e>
 *   enable          --email <e>
 *   reset-password  --email <e>         (revokes every session)
 *   reset-mfa       --email <e>         (lost authenticator; revokes every session)
 *   unlock          --email <e>         (clears the failed-login lockout)
 *   revoke-sessions --email <e>
 *
 * Passwords are never taken from argv (shell history, `ps`). They are read from ADMIN_PASSWORD,
 * from stdin when piped, or from a hidden interactive prompt.
 * Requires DATABASE_URL (packages/database/.env is loaded automatically).
 */
import { userInfo } from "node:os";
import { createInterface } from "node:readline";
import { ADMIN_ROLES, isAdminRole, type AdminRole } from "@chor-police/shared";
import { createPrismaClient } from "../src/client";
import {
  AdminInputError,
  createAdminAccount,
  normalizeEmail,
  revokeAdminSessions,
  setAdminPassword,
  writeAudit,
} from "../src/admin-auth";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function need(name: string): string {
  const v = arg(name);
  if (!v) fail(`Missing --${name}`);
  return v;
}

function fail(msg: string): never {
  console.error(`error: ${msg}`);
  process.exit(1);
}

async function readPassword(prompt: string): Promise<string> {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  if (!process.stdin.isTTY) {
    let data = "";
    for await (const chunk of process.stdin) data += chunk;
    return data.replace(/\r?\n$/, "");
  }
  const ask = (q: string) =>
    new Promise<string>((resolve) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
      // Hide typed characters.
      (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
        if (s.includes(q)) process.stdout.write(q);
      };
      rl.question(q, (answer) => {
        rl.close();
        process.stdout.write("\n");
        resolve(answer);
      });
    });
  const a = await ask(prompt);
  const b = await ask("Repeat: ");
  if (a !== b) fail("Passwords do not match");
  return a;
}

async function main() {
  const cmd = process.argv[2];
  const url = process.env.DATABASE_URL;
  if (!url) fail("DATABASE_URL is not set");
  const db = createPrismaClient(url);
  const actor = `cli:${userInfo().username}`;
  const audit = (action: string, targetId: string | null, details?: Record<string, unknown>) =>
    writeAudit(db, { adminId: null, actorEmail: actor, action, targetType: "admin", targetId, outcome: "success", details: details ?? null });

  const findByEmail = async () => {
    const email = normalizeEmail(need("email"));
    const a = await db.adminAccount.findUnique({ where: { email } });
    if (!a) fail(`No admin with e-mail ${email}`);
    return a;
  };

  try {
    switch (cmd) {
      case "create": {
        const role = need("role").toUpperCase();
        if (!isAdminRole(role)) fail(`--role must be one of ${ADMIN_ROLES.join(", ")}`);
        const password = await readPassword("Password: ");
        const a = await createAdminAccount(db, { email: need("email"), displayName: need("name"), role, password });
        await audit("admin.create", a.id, { email: a.email, role: a.role, via: "cli" });
        console.log(`Created ${a.role} ${a.email} (${a.id})`);
        break;
      }
      case "list": {
        const rows = await db.adminAccount.findMany({ orderBy: { createdAt: "asc" } });
        console.table(
          rows.map((r) => ({
            email: r.email,
            name: r.displayName,
            role: r.role,
            status: r.status,
            mfa: r.mfaEnabled,
            locked: !!r.lockedUntil && r.lockedUntil > new Date(),
            lastLogin: r.lastLoginAt?.toISOString() ?? "",
          })),
        );
        break;
      }
      case "set-role": {
        const a = await findByEmail();
        const role = need("role").toUpperCase() as AdminRole;
        if (!isAdminRole(role)) fail(`--role must be one of ${ADMIN_ROLES.join(", ")}`);
        await db.adminAccount.update({ where: { id: a.id }, data: { role } });
        const revoked = await revokeAdminSessions(db, a.id);
        await audit("admin.update", a.id, { email: a.email, role: { from: a.role, to: role }, sessionsRevoked: revoked, via: "cli" });
        console.log(`${a.email}: ${a.role} → ${role} (${revoked} sessions revoked)`);
        break;
      }
      case "disable":
      case "enable": {
        const a = await findByEmail();
        const status = cmd === "disable" ? "DISABLED" : "ACTIVE";
        await db.adminAccount.update({ where: { id: a.id }, data: { status } });
        const revoked = cmd === "disable" ? await revokeAdminSessions(db, a.id) : 0;
        await audit("admin.update", a.id, { email: a.email, status: { from: a.status, to: status }, sessionsRevoked: revoked, via: "cli" });
        console.log(`${a.email}: ${status}`);
        break;
      }
      case "reset-password": {
        const a = await findByEmail();
        await setAdminPassword(db, a.id, await readPassword("New password: "));
        await audit("admin.reset_password", a.id, { email: a.email, via: "cli" });
        console.log(`${a.email}: password reset, all sessions revoked`);
        break;
      }
      case "reset-mfa": {
        const a = await findByEmail();
        await db.adminAccount.update({ where: { id: a.id }, data: { mfaEnabled: false, mfaSecret: null, mfaLastStep: null } });
        const revoked = await revokeAdminSessions(db, a.id);
        await audit("admin.reset_mfa", a.id, { email: a.email, sessionsRevoked: revoked, via: "cli" });
        console.log(`${a.email}: MFA removed, ${revoked} sessions revoked`);
        break;
      }
      case "unlock": {
        const a = await findByEmail();
        await db.adminAccount.update({ where: { id: a.id }, data: { lockedUntil: null, failedLoginCount: 0 } });
        await audit("admin.unlock", a.id, { email: a.email, via: "cli" });
        console.log(`${a.email}: unlocked`);
        break;
      }
      case "revoke-sessions": {
        const a = await findByEmail();
        const n = await revokeAdminSessions(db, a.id);
        await audit("admin.revoke_sessions", a.id, { email: a.email, count: n, via: "cli" });
        console.log(`${a.email}: ${n} sessions revoked`);
        break;
      }
      default:
        console.log(
          "Usage: npm run admin -w @chor-police/database -- <create|list|set-role|disable|enable|reset-password|reset-mfa|unlock|revoke-sessions> [--email e] [--name n] [--role r]",
        );
        process.exitCode = cmd ? 1 : 0;
    }
  } catch (err) {
    if (err instanceof AdminInputError) fail(err.message);
    throw err;
  } finally {
    await db.$disconnect();
  }
}

void main();
