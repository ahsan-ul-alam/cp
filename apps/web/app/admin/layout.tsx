import type { Metadata } from "next";
import { ThemeSync } from "@/components/admin/theme";
import "./admin.css";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Chor Police Admin" },
  robots: { index: false, follow: false },
};

/**
 * Admin section root. Visually separate from the game (own tokens, system font). No data is read
 * here: every page loads through /api/admin/*, which enforces authentication and RBAC.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="admin-root" lang="en">
      <ThemeSync />
      {children}
    </div>
  );
}
