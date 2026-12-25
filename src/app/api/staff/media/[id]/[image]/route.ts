import { NextRequest } from 'next/server';
import { imageBytes } from '@/server/clinical';
import { roles } from '@/lib/staff';
import { handle, session } from '@/server/http';
export function GET(req: NextRequest, { params }: { params: Promise<{ id: string; image: string }> }) {
  return handle(async () => {
    const { id, image } = await params;
    const format = req.nextUrl.searchParams.get('format');
    const accept = req.headers.get('accept') || '';
    const webp = format === 'webp' || (format !== 'original' && accept.includes('image/webp'));
    const widthParam = Number(req.nextUrl.searchParams.get('w'));
    const width = Number.isInteger(widthParam) && widthParam > 0 ? widthParam : undefined;
    return imageBytes(await session(req, roles), id, image, { webp, width });
  });
}
