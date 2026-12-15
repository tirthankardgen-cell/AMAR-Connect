import { NextRequest } from 'next/server';
import { clinicalRecord } from '@/server/clinical';
import { deletePatient, editPatient } from '@/server/patients';
import { reviewRoles } from '@/lib/staff';
import { handle, jsonBody, json, recordJson, sameOrigin, session } from '@/server/http';
type Context = { params: Promise<{ id: string }> };
export function GET(req: NextRequest, { params }: Context) {
  return handle(async () =>
    recordJson(await clinicalRecord(await session(req, reviewRoles), (await params).id)),
  );
}
export function POST(req: NextRequest, { params }: Context) {
  return handle(async () => {
    sameOrigin(req);
    return recordJson(
      (await clinicalRecord(await session(req, reviewRoles), (await params).id, true)).report,
    );
  });
}
export function PATCH(req: NextRequest, { params }: Context) {
  return handle(async () => {
    const body = await jsonBody(req);
    return json(
      await editPatient(await session(req, reviewRoles), (await params).id, body),
    );
  });
}
export function DELETE(req: NextRequest, { params }: Context) {
  return handle(async () => {
    sameOrigin(req);
    return json(await deletePatient(await session(req, reviewRoles), (await params).id));
  });
}
