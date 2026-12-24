import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { privateDestination, reject, StaffError, type Role } from '../lib/staff.ts';
import { requireSession, SESSION_COOKIE } from './staff.ts';

export function sameOrigin(req: Request) {
  const url = new URL(req.url);
  // Next can normalize the request URL to localhost. Host retains the authority the browser used.
  const protocol = process.env.VERCEL ? 'https:' : url.protocol;
  const authority = req.headers.get('host') || url.host;
  if (req.headers.get('origin') !== protocol + '//' + authority) {
    reject(403, 'origin', 'Please submit this request from the staff website.');
  }
}
export async function jsonBody(req: Request) {
  sameOrigin(req);
  if (!req.headers.get('content-type')?.startsWith('application/json'))
    reject(415, 'invalid', 'JSON is required.');
  const text = await req.text();
  if (text.length > 32768) reject(413, 'invalid', 'The request is too large.');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    reject(400, 'invalid', 'The request could not be read.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    reject(400, 'invalid', 'Invalid form values.');
  return parsed as Record<string, unknown>;
}
export const session = (req: NextRequest, role?: Role | readonly Role[]) =>
  requireSession(req.cookies.get(SESSION_COOKIE)?.value, role);
export async function privatePage(path: string, role?: Role | readonly Role[]) {
  try {
    return await requireSession((await cookies()).get(SESSION_COOKIE)?.value, role);
  } catch (error) {
    if (error instanceof StaffError && error.status === 403 && role) redirect('/dashboard');
    redirect('/login?next=' + encodeURIComponent(privateDestination(path)));
  }
}
export function json(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      'Cache-Control': 'private, no-store, max-age=0',
      Vary: 'Cookie',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
export function recordJson(data: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset === bytes.length) {
        controller.close();
        return;
      }
      const end = Math.min(offset + 64 * 1024, bytes.length);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
      Vary: 'Cookie',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
export async function handle(work: () => Promise<Response>) {
  try {
    return await work();
  } catch (e) {
    if (e instanceof StaffError) return json({ code: e.code, error: e.message }, e.status);
    return json(
      {
        code: 'unavailable',
        error: 'The staff service is unavailable. Please try again or contact your administrator.',
      },
      503,
    );
  }
}
