import { NextRequest } from 'next/server';
import { attach } from '@/server/operations';
import { reject, reviewRoles, roles } from '@/lib/staff';
import { reportForScope } from '@/lib/vital-signs';
import { cachedClinicalRecord, clinicalRecord } from '@/server/clinical';
import { deletePatient, editPatient } from '@/server/patients';
import { handle, jsonBody, json, recordJson, sameOrigin, session } from '@/server/http';
type Context = { params: Promise<{ id: string }> };
export function GET(req: NextRequest, { params }: Context) {
  return handle(async () =>
    recordJson(await cachedClinicalRecord(await session(req, reviewRoles), (await params).id)),
  );
}
export function POST(req: NextRequest, { params }: Context) {
  return handle(async () => {
    const { scope = 'full' } = await jsonBody(req);
    if (scope !== 'latest' && scope !== 'full') reject(400, 'invalid', 'Choose a report type.');
    const { report } = await clinicalRecord(await session(req, roles), (await params).id, true);
    return recordJson(reportForScope(report, scope));
  });
}
export function PATCH(req: NextRequest, { params }: Context) {
  return handle(async () => {
    if (req.headers.get('content-type')?.startsWith('multipart/form-data')) {
      sameOrigin(req);
      const actor = await session(req, reviewRoles);
      if (Number(req.headers.get('content-length')) > 4 * 1024 * 1024 + 32768)
        reject(413, 'large', 'Upload the image in smaller parts.');
      const form = await req.formData();
      form.set('patient', (await params).id);
      return json(await attach(actor, form, true));
    }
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
