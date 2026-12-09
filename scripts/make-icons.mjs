// Regenerates the app icons in public/icons from the cburnett white knight (public/pieces/wN.svg).
// Run with: node scripts/make-icons.mjs  (needs Playwright and Chrome; the PNGs are committed so CI doesn't run this)
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const knight = readFileSync('public/pieces/wN.svg', 'utf8').replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const GREEN = '#5d8b3a';
// knightScale: how much of the 45-unit piece box fills the icon. Maskable icons keep the knight inside the 80% safe zone.
const svg = ({ rounded, knightScale }) => {
  const size = 512, k = size * knightScale, off = (size - k) / 2;
  const bg = rounded ? `<rect width="${size}" height="${size}" rx="${size * 0.22}" fill="${GREEN}"/>` : `<rect width="${size}" height="${size}" fill="${GREEN}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${bg}<g transform="translate(${off} ${off - k * 0.02}) scale(${k / 45})">${knight}</g></svg>`;
};
const icons = {
  any: svg({ rounded: true, knightScale: 0.78 }),
  full: svg({ rounded: false, knightScale: 0.6 }),
};
writeFileSync('public/icons/icon.svg', icons.any);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome' });
const page = await browser.newPage();
const render = async (markup, px, out) => {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${px}px;height:${px}px}</style>${markup}`);
  await page.screenshot({ path: out, omitBackground: true });
};
await render(icons.any, 192, 'public/icons/icon-192.png');
await render(icons.any, 512, 'public/icons/icon-512.png');
await render(icons.full, 512, 'public/icons/maskable-512.png');
await render(icons.full, 180, 'public/icons/apple-touch-icon.png'); // iOS rounds the corners itself
await browser.close();
console.log('Icons written to public/icons');
