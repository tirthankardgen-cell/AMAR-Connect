import { NextRequest } from 'next/server';
import { cachedDirectory } from '@/server/clinical';
import { reviewRoles } from '@/lib/staff';
import { handle, json, session } from '@/server/http';
export function GET(req: NextRequest) {
  return handle(async () =>
    json(
      await cachedDirectory(
        await session(req, reviewRoles),
        req.nextUrl.searchParams.get('after') || '',
      ),
    ),
  );
}
