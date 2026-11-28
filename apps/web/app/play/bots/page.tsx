import type { Metadata } from "next";
import { BotGame } from "@/components/modes/bot-game";

export const metadata: Metadata = { title: "Play with Bots" };

export default function BotsPage() {
  return <BotGame />;
}
