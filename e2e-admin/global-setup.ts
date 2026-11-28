import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** Per-run throwaway credentials live outside the repository. */
export const ACCOUNTS_FILE = path.join(tmpdir(), "chor-police-admin-e2e.json");

/**
 * Provisions test accounts with the real admin CLI (the only supported provisioning path) and a
 * guest identity to moderate.
 */
export default function globalSetup() {
  const db = process.env.TEST_DATABASE_URL;
  if (!db) throw new Error("TEST_DATABASE_URL is required for the admin E2E suite");
  const root = path.resolve(__dirname, "..");
  const tag = randomBytes(3).toString("hex");
  const password = `E2e-Pass-${randomBytes(6).toString("hex")}!`;
  const accounts = {
    super: `e2e-super-${tag}@example.test`,
    moderator: `e2e-mod-${tag}@example.test`,
    analyst: `e2e-analyst-${tag}@example.test`,
  };
  const roles = { super: "SUPER_ADMIN", moderator: "MODERATOR", analyst: "ANALYST" } as const;
  for (const [k, email] of Object.entries(accounts)) {
    execFileSync("npx", ["tsx", "scripts/admin.ts", "create", "--email", email, "--name", `E2E ${k}`, "--role", roles[k as keyof typeof roles]], {
      cwd: path.join(root, "packages/database"),
      env: { ...process.env, DATABASE_URL: db, ADMIN_PASSWORD: password },
      stdio: "pipe",
    });
  }
  const guestId = `g_e2e${tag}moderate`.padEnd(24, "x");
  execFileSync("npx", ["tsx", "e2e-admin/seed-guest.ts", guestId, `E2E Tiger ${tag}`], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: db },
    stdio: "pipe",
  });
  writeFileSync(ACCOUNTS_FILE, JSON.stringify({ tag, password, accounts, guestId }, null, 2), { mode: 0o600 });
}
