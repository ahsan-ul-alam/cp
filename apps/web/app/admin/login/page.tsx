import { Suspense } from "react";
import { LoginScreen } from "@/components/admin/screens/login";

export const metadata = { title: "Sign in" };

export default function AdminLoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginScreen />
    </Suspense>
  );
}
