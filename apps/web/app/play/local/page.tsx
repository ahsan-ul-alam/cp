import type { Metadata } from "next";
import { LocalGame } from "@/components/modes/local-game";

export const metadata: Metadata = { title: "Local Multiplayer" };

export default function LocalPage() {
  return <LocalGame />;
}
