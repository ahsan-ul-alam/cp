"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  Activity,
  BarChart3,
  DoorOpen,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import type { Permission } from "@chor-police/shared";
import { cn } from "@/lib/utils";
import { useAdmin, type LiveStatus } from "./provider";
import { ThemeToggle } from "./theme";
import { Button } from "./ui";

const NAV: { href: string; label: string; icon: typeof Activity; permission: Permission }[] = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, permission: "dashboard:view" },
  { href: "/admin/rooms", label: "Live rooms", icon: DoorOpen, permission: "rooms:view" },
  { href: "/admin/players", label: "Players", icon: Users, permission: "players:view" },
  { href: "/admin/analytics", label: "Analytics", icon: BarChart3, permission: "analytics:view" },
  { href: "/admin/system", label: "System health", icon: Activity, permission: "system:view" },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText, permission: "audit:view" },
  { href: "/admin/admins", label: "Admin accounts", icon: ShieldCheck, permission: "admins:manage" },
];

function LiveIndicator({ status, error }: { status: LiveStatus; error: string | null }) {
  const label =
    status === "live" ? "Live" : status === "connecting" ? "Connecting…" : status === "off" ? "Offline" : "Live updates unavailable";
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border border-(--a-border) px-2.5 py-1 text-[12px] text-(--a-text-2)"
      title={status === "unavailable" && error ? `${error} — data refreshes by polling` : undefined}
      data-testid="live-status"
      data-status={status}
    >
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full",
          status === "live" && "admin-pulse bg-(--a-good)",
          status === "connecting" && "bg-(--a-warning)",
          (status === "unavailable" || status === "off") && "bg-(--a-text-3)",
        )}
      />
      {label}
    </span>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { can } = useAdmin();
  return (
    <nav aria-label="Admin" className="flex flex-col gap-0.5 px-2">
      {NAV.filter((n) => can(n.permission)).map((n) => {
        const active = n.href === "/admin" ? pathname === "/admin" : pathname.startsWith(n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors",
              active ? "bg-(--a-accent-soft) text-(--a-accent)" : "text-(--a-text-2) hover:bg-(--a-hover) hover:text-(--a-text)",
            )}
          >
            <n.icon className="size-4" aria-hidden />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

function Brand() {
  return (
    <div className="flex h-14 items-center gap-2 px-4">
      <span className="grid size-7 place-items-center rounded-md bg-(--a-accent) text-[13px] font-bold text-white">CP</span>
      <div className="leading-tight">
        <div className="text-[13.5px] font-semibold">Chor Police</div>
        <div className="text-[11px] text-(--a-text-3)">Admin Control Center</div>
      </div>
    </div>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const { me, live, liveError, logout } = useAdmin();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-(--a-border) bg-(--a-surface) lg:flex">
        <Brand />
        <div className="mt-2 flex-1 overflow-y-auto">
          <NavList />
        </div>
        <div className="border-t border-(--a-border) p-3 text-[12px] text-(--a-text-3)">
          Times shown in <span className="font-medium text-(--a-text-2)">{me.timezone}</span>
        </div>
      </aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button className="absolute inset-0 bg-black/40" aria-label="Close navigation" onClick={() => setOpen(false)} />
          <aside className="relative flex h-full w-64 flex-col bg-(--a-surface)">
            <div className="flex items-center justify-between pr-2">
              <Brand />
              <Button variant="ghost" size="icon" aria-label="Close navigation" onClick={() => setOpen(false)}>
                <X />
              </Button>
            </div>
            <NavList onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-(--a-border) bg-(--a-surface)/95 px-4 backdrop-blur">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation" onClick={() => setOpen(true)}>
            <Menu />
          </Button>
          <div className="flex-1" />
          <LiveIndicator status={live} error={liveError} />
          <ThemeToggle />
          <Link
            href="/admin/account"
            className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-(--a-hover)"
            title="Account & security"
          >
            <KeyRound className="size-4 text-(--a-text-3)" aria-hidden />
            <span className="hidden text-right leading-tight sm:block">
              <span className="block text-[12.5px] font-medium" data-testid="admin-name">
                {me.admin.displayName}
              </span>
              <span className="block text-[11px] text-(--a-text-3)" data-testid="admin-role">
                {me.admin.roleLabel}
              </span>
            </span>
          </Link>
          <Button variant="ghost" size="icon" aria-label="Sign out" title="Sign out" onClick={() => void logout()} data-testid="logout">
            <LogOut />
          </Button>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6">{children}</main>
      </div>
    </div>
  );
}

export function ShellFallback() {
  return (
    <div className="grid min-h-dvh place-items-center text-[13px] text-(--a-text-2)" aria-busy="true">
      Loading Admin Control Center…
    </div>
  );
}
