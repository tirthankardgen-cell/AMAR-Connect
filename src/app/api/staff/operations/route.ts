import { NextRequest } from 'next/server';
import { handle, json, jsonBody, sameOrigin, session } from '@/server/http';
import { attach, cachedOperations, saveIntake } from '@/server/operations';
import { intakeRoles, reject } from '@/lib/staff';
export function GET(req: NextRequest) {
  return handle(async () => json(await cachedOperations(await session(req, intakeRoles))));
}
export function POST(req: NextRequest) {
  return handle(async () => {
    sameOrigin(req);
    const actor = await session(req, intakeRoles);
    if (req.headers.get('content-type')?.startsWith('multipart/form-data')) {
      if (Number(req.headers.get('content-length')) > 8 * 1024 * 1024 + 32768)
        reject(413, 'large', 'Image too large.');
      return json(await attach(actor, await req.formData()));
    }
    return json(await saveIntake(actor, await jsonBody(req)));
  });
}
