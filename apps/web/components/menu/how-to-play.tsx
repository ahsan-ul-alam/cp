"use client";

import { createPresetRules, ROLE_IDS } from "@chor-police/game-engine";
import { RoleChip, TopBar } from "@/components/common";
import { Panel } from "@/components/ui/controls";
import { useT } from "@/lib/i18n";
import { formatNumber } from "@/lib/utils";

const STEPS = {
  bn: [
    "চারজন মিলে খেলা। খাতার একটা পাতা ছিঁড়ে চার টুকরো করা হয় — বাবু, পুলিশ, ডাকাত, চোর।",
    "কাগজগুলো ভাঁজ করে মেশানো হয়, প্রত্যেকে একটা করে তোলে। নিজের কাগজ চুপি চুপি দেখুন — কাউকে দেখাবেন না!",
    "পুলিশ নিজের পরিচয় জানায়, তারপর বাকি তিনজনের মধ্যে চোর খুঁজে বের করে। একবারই অনুমান করা যাবে।",
    "ঠিক ধরলে সবাই নিজের পয়েন্ট পায়। ভুল ধরলে পুলিশের পয়েন্ট চলে যায় চোরের কাছে, পুলিশ পায় শূন্য।",
    "নির্ধারিত রাউন্ড শেষে যার মোট পয়েন্ট সবচেয়ে বেশি, সে-ই জয়ী। সমান হলে যৌথ বিজয়ী!",
  ],
  en: [
    "Four players. A notebook page is torn into four slips: Babu, Police, Dakat and Chor.",
    "The slips are folded and shuffled; everyone takes one. Peek at yours secretly — don't let anyone see!",
    "The Police announces themselves and must find the Chor among the other three. Only one guess!",
    "Correct: everyone scores their slip's points. Wrong: the Chor takes the Police's points and the Police gets zero.",
    "After the set number of rounds, the highest total wins. Ties share the win!",
  ],
};

export function HowToPlay() {
  const { t, lang } = useT();
  const rules = createPresetRules("classic");
  return (
    <main className="bg-classroom min-h-dvh">
      <TopBar back="/" title={t("howto.title")} />
      <div className="safe-px safe-pb mx-auto max-w-md space-y-4 py-2">
        <Panel className="bg-notebook">
          <ol className="space-y-4 pl-10">
            {STEPS[lang].map((s, i) => (
              <li key={i} className="relative leading-relaxed text-ink">
                <span className="absolute -left-9 font-hand text-2xl text-danger">
                  {formatNumber(i + 1, lang)}.
                </span>
                {s}
              </li>
            ))}
          </ol>
        </Panel>
        <Panel>
          <table className="w-full">
            <tbody>
              {ROLE_IDS.map((r) => (
                <tr key={r} className="border-b border-walnut/10 last:border-0">
                  <td className="py-2">
                    <RoleChip role={r} rules={rules} mode="both" />
                  </td>
                  <td className="py-2 text-right font-display text-lg font-bold text-ink">
                    {formatNumber(rules.roles[r].points, lang)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-ink-soft">{t("settings.preset.classic.desc")}</p>
        </Panel>
      </div>
    </main>
  );
}
