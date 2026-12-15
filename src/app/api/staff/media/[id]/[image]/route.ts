import { NextRequest } from 'next/server';
import { imageBytes } from '@/server/clinical';
import { reviewRoles } from '@/lib/staff';
import { handle, session } from '@/server/http';
export function GET(req: NextRequest, { params }: { params: Promise<{ id: string; image: string }> }) {
  return handle(async () => {
    const { id, image } = await params;
    return imageBytes(await session(req, reviewRoles), id, image);
  });
}
