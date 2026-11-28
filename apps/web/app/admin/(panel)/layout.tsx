import { Suspense } from "react";
import { AdminProvider } from "@/components/admin/provider";
import { AdminShell, ShellFallback } from "@/components/admin/shell";

export default function PanelLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<ShellFallback />}>
      <AdminProvider fallback={<ShellFallback />}>
        <AdminShell>{children}</AdminShell>
      </AdminProvider>
    </Suspense>
  );
}
