import type { Metadata, Viewport } from "next";
import { Galada, Hind_Siliguri, Kalam, Noto_Color_Emoji, Outfit } from "next/font/google";
import { Providers } from "@/components/providers";
import "./globals.css";

/** Bengali-first UI font (also covers Latin). */
const bangla = Hind_Siliguri({
  variable: "--font-bangla",
  subsets: ["bengali", "latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

/** Clean modern secondary font for English text and numerals. */
const latin = Outfit({
  variable: "--font-latin",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
});

/** Handwriting for the paper slips and the logo. */
const handBn = Galada({
  variable: "--font-hand-bn",
  subsets: ["bengali", "latin"],
  weight: "400",
  display: "swap",
});
const handEn = Kalam({
  variable: "--font-hand-en",
  subsets: ["latin"],
  weight: ["400", "700"],
  display: "swap",
});

/** Consistent avatars/role icons on devices with old or missing emoji fonts (served in small unicode-range chunks). */
const emoji = Noto_Color_Emoji({
  variable: "--font-emoji",
  subsets: ["emoji"],
  weight: "400",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: {
    default: "চোর পুলিশ | Chor Police",
    template: "%s · চোর পুলিশ",
  },
  description:
    "ছোটবেলার খাতা ছেঁড়া সেই খেলা, এবার অনলাইনে! A nostalgic multiplayer paper-slip game for four players.",
  applicationName: "Chor Police",
  appleWebApp: { capable: true, title: "চোর পুলিশ", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#3a2414",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="bn"
      className={`${bangla.variable} ${latin.variable} ${handBn.variable} ${handEn.variable} ${emoji.variable} h-full antialiased`}
    >
      <body className="min-h-dvh">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
