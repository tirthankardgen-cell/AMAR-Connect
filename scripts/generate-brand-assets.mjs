// Run from the dashboard checkout. Pass the directory containing the three supplied PNGs.
import { join } from 'node:path';
import sharp from 'sharp';

const source = process.argv[2] ?? join('..', 'docs', 'planning', 'ui', 'brand');
const wordmark = join(source, 'amar-wordmark.png');
const lockup = join(source, 'amar-lockup-ecg.png');
const icon = join(source, 'amar-app-icon.png');

// Keep the complete wordmark and cross for navigation. The ECG lockup includes the full name.
await sharp(wordmark).extract({ left: 448, top: 184, width: 1316, height: 273 })
  .resize({ width: 576 }).png().toFile('public/amar-wordmark.png');
const logo = await sharp(lockup).extract({ left: 86, top: 414, width: 1090, height: 454 })
  .resize({ width: 900 }).png().toBuffer();
await sharp(logo).toFile('public/amar-logo.png');
await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#ffffff' } })
  .composite([{ input: logo, gravity: 'centre' }]).png().toFile('public/social-preview.png');

for (const [file, size] of [
  ['public/favicon.png', 32],
  ['src/app/icon.png', 48],
  ['src/app/apple-icon.png', 180],
  ['public/app-icon-192.png', 192],
  ['public/app-icon-512.png', 512],
]) {
  await sharp(icon).resize(size, size).png().toFile(file);
}
