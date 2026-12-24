// Run from the dashboard checkout. Pass the directory containing the supplied brand PNGs.
import { join } from 'node:path';
import sharp from 'sharp';

const source = process.argv[2] ?? join('..', 'docs', 'planning', 'ui', 'brand');
const wordmark = join(source, 'amar-wordmark.png');
const lockup = join(source, 'amar-lockup-ecg.png');


// Keep the complete wordmark and cross for navigation. The ECG lockup includes the full name.
await sharp(wordmark).extract({ left: 448, top: 184, width: 1316, height: 273 })
  .resize({ width: 576 }).png().toFile('public/amar-wordmark.png');
const logo = await sharp(lockup).extract({ left: 86, top: 414, width: 1090, height: 454 })
  .resize({ width: 900 }).png().toBuffer();
await sharp(logo).toFile('public/amar-logo.png');
// A compact, high-contrast variation of the supplied A and medical cross.
const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="108" fill="#113439"/>
  <path d="M129 390 Q212 282 323 274" fill="none" stroke="#43dfc9" stroke-width="43"/>
  <path d="M55 403 L214 115 Q237 73 260 115 L419 403 H357 L237 181 L117 403Z" fill="white"/>
  <path d="M385 66V180M328 123H442" stroke="#43dfc9" stroke-linecap="round" stroke-width="34"/>
</svg>`);
const banner = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <rect width="1200" height="630" fill="#f4faf9"/>
  <rect x="0" y="0" width="1200" height="12" fill="#00857e"/>
  <circle cx="1095" cy="274" r="330" fill="#d6f2ed"/>
  <circle cx="1095" cy="274" r="282" fill="none" stroke="#98d9cd" stroke-width="2"/>
  <g font-family="Arial, sans-serif" font-weight="bold">
    <text x="288" y="125" font-size="38" fill="#162b30">Connect</text>
    <text x="76" y="295" font-size="78" letter-spacing="-3" fill="#162b30">Field screening.</text>
    <text x="76" y="385" font-size="78" letter-spacing="-3" fill="#006d67">Connected care.</text>
    <text x="80" y="540" font-size="26" font-weight="normal" fill="#39595b">Automated Medical Assessment &amp; Recording</text>
  </g>
</svg>`);
const mark = await sharp('public/amar-wordmark.png').resize({width:190}).png().toBuffer();
await sharp(banner).composite([
  {input:mark,left:80,top:90,blend:'multiply'},
  {input:await sharp(tile).resize(278).png().toBuffer(),left:822,top:176},
]).png().toFile('public/social-preview.png');

for (const [file, size] of [
  ['public/favicon.png', 32],
  ['src/app/icon.png', 48],
  ['src/app/apple-icon.png', 180],
  ['public/app-icon-192.png', 192],
  ['public/app-icon-512.png', 512],
]) {
  const image = sharp(tile).resize(size, size);
  if (file.includes('apple-icon')) image.flatten({ background: '#113439' });
  await image.png().toFile(file);
}
