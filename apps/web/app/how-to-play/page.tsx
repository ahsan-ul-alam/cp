import type { Metadata } from "next";
import { HowToPlay } from "@/components/menu/how-to-play";

export const metadata: Metadata = { title: "How to Play" };

export default function Page() {
  return <HowToPlay />;
}
