import type { Metadata } from "next";
import { OnlineHub } from "@/components/online/online-hub";

export const metadata: Metadata = { title: "Play Online" };

export default function OnlinePage() {
  return <OnlineHub />;
}
