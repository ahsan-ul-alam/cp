#!/usr/bin/env node
/**
 * Generate every icon the web app / PWA needs from ONE square source icon (SVG or PNG ≥ 1024px).
 *
 *   node scripts/brand-assets.mjs --icon path/to/icon.svg [--logo path/to/logo-horizontal.svg]
 *                                 [--bg "#3a2414"] [--out apps/web]
 *
 * Writes (relative to --out, default apps/web):
 *   app/favicon.ico                 16/32/48 px (PNG-in-ICO)
 *   app/icon.svg | app/icon.png     browser tab icon (SVG copied as-is; PNG rendered at 96 px)
 *   app/apple-icon.png              180 px, opaque background (iOS ignores transparency)
 *   public/icons/icon-192.png       PWA
 *   public/icons/icon-512.png       PWA
 *   public/icons/maskable-512.png   PWA maskable (icon inside the 80% safe zone)
 *   public/brand/logo-horizontal.*  copied when --logo is given
 * Requires Playwright's Chromium (`npx playwright install chromium`).
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc),
      [],
    ),
);
if (!args.icon) {
  console.error(
    "usage: node scripts/brand-assets.mjs --icon <square icon .svg|.png> [--logo <horizontal logo>] [--bg #hex] [--out apps/web]",
  );
  process.exit(2);
}
const out = path.resolve(args.out ?? "apps/web");
const bg = args.bg ?? "#3a2414";
const iconPath = path.resolve(args.icon);
const ext = path.extname(iconPath).toLowerCase();
if (![".svg", ".png"].includes(ext)) throw new Error("icon must be .svg or .png");
const mime = ext === ".svg" ? "image/svg+xml" : "image/png";
const dataUrl = `data:${mime};base64,${fs.readFileSync(iconPath).toString("base64")}`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function render(size, { pad = 0, background = null } = {}) {
  const inner = Math.round(size * (1 - 2 * pad));
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;background:${background ?? "transparent"}">
       <img id="i" src="${dataUrl}" style="width:${inner}px;height:${inner}px;object-fit:contain">
     </body></html>`,
  );
  await page.waitForFunction(
    () => document.getElementById("i").complete && document.getElementById("i").naturalWidth > 0,
  );
  return page.screenshot({ omitBackground: background === null, type: "png" });
}

function ico(pngs) {
  // ICONDIR + ICONDIRENTRY[] + PNG payloads (PNG-compressed ICO, supported by all current browsers).
  const header = Buffer.alloc(6 + 16 * pngs.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);
  let offset = header.length;
  pngs.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt8(0, e + 2);
    header.writeUInt8(0, e + 3);
    header.writeUInt16LE(1, e + 4);
    header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...pngs.map((p) => p.data)]);
}

const write = (rel, data) => {
  const f = path.join(out, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
  console.log(`wrote ${path.relative(process.cwd(), f)} (${data.length} bytes)`);
};

// Sequential on purpose: render() reuses one page/viewport.
const favicons = [];
for (const size of [16, 32, 48]) favicons.push({ size, data: await render(size) });
write("app/favicon.ico", ico(favicons));
if (ext === ".svg") {
  write("app/icon.svg", fs.readFileSync(iconPath));
  fs.rmSync(path.join(out, "app/icon.png"), { force: true });
} else {
  // Linked from every page <head>: keep it small; large sizes live in public/icons (PWA only).
  write("app/icon.png", await render(96));
  fs.rmSync(path.join(out, "app/icon.svg"), { force: true });
}
write("app/apple-icon.png", await render(180, { pad: 0.08, background: bg }));
write("public/icons/icon-192.png", await render(192));
write("public/icons/icon-512.png", await render(512));
write("public/icons/maskable-512.png", await render(512, { pad: 0.12, background: bg }));

if (args.logo) {
  const lp = path.resolve(args.logo);
  const lext = path.extname(lp).toLowerCase();
  if (![".svg", ".png", ".webp"].includes(lext))
    throw new Error("logo must be .svg, .png or .webp");
  for (const e of [".svg", ".png", ".webp"])
    fs.rmSync(path.join(out, `public/brand/logo-horizontal${e}`), { force: true });
  write(`public/brand/logo-horizontal${lext}`, fs.readFileSync(lp));
}
await browser.close();
console.log("brand assets generated");
