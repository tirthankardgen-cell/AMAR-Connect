import sharp from 'sharp';
import { reject } from '../lib/staff.ts';

export type DetectedImageFormat = 'image/png' | 'image/jpeg' | 'image/webp';

const PNG_IEND = Buffer.from('49454e44ae426082', 'hex');

export function detectImageType(body: Buffer): DetectedImageFormat | '' {
  if (body.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (body.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP')
    return 'image/webp';
  return '';
}

export function hasCompleteImageContainer(body: Buffer, type: DetectedImageFormat): boolean {
  if (type === 'image/png') {
    return body.length >= 24 && body.subarray(body.length - 8).equals(PNG_IEND);
  }
  if (type === 'image/jpeg') {
    let end = body.length - 1;
    while (end > 2 && body[end] === 0) end -= 1;
    return end >= 3 && body[end - 1] === 0xff && body[end] === 0xd9;
  }
  if (type === 'image/webp') {
    return body.length >= 16 && body.readUInt32LE(4) + 8 === body.length;
  }
  return false;
}

export async function encodePatientWebp(
  body: Buffer,
  options: { width?: number; quality?: number } = {},
): Promise<Buffer> {
  const maxDimension = options.width && options.width > 0 ? Math.min(options.width, 2400) : 2048;
  const quality = options.quality ?? 82;
  try {
    let pipeline = sharp(body, { failOn: 'error', limitInputPixels: 64_000_000 }).rotate();
    pipeline = pipeline.resize({
      width: maxDimension,
      height: maxDimension,
      fit: 'inside',
      withoutEnlargement: true,
    });
    return await pipeline.webp({ quality, effort: 4 }).toBuffer();
  } catch {
    return reject(400, 'invalid', 'Choose a valid JPEG, PNG or WebP image.');
  }
}
