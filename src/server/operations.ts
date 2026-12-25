import { createHash } from 'node:crypto';
import { FieldPath, FieldValue, type DocumentData, type Query } from 'firebase-admin/firestore';
import { bucket, db } from './firebase.ts';
import { audit, logAccess } from './staff.ts';
import { latestPortrait, originals, portraitSite } from './clinical.ts';
import { cacheVersion, cachedJson, invalidatePatientCache } from './redis.ts';
import { detectImageType, encodePatientWebp, hasCompleteImageContainer } from './webp.ts';
import { fullAdmin, key, field, reject, type Staff } from '../lib/staff.ts';
import {
  createPatientProfile,
  registrationPrefix,
  validatePatientInput,
} from '../lib/patient-profile.ts';
import { normalizePatient } from '../lib/model.ts';
async function allDocuments(query: Query<DocumentData>) {
  const ordered = query.orderBy(FieldPath.documentId()),
    rows: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  let page = await ordered.limit(100).get();
  while (page.size) {
    rows.push(...page.docs);
    if (page.size < 100) break;
    page = await ordered.startAfter(page.docs[page.size - 1]).limit(100).get();
  }
  return rows;
}
async function permitted(staff: Staff, site: unknown): Promise<string> {
  if (fullAdmin(staff)) {
    const id = key(site);
    if (!(await db().collection('sites').doc(id).get()).exists)
      reject(400, 'invalid', 'Choose a registered site.');
    return id;
  }
  if (typeof site !== 'string' || !staff.sites.includes(site))
    reject(403, 'scope', 'Choose one of your assigned sites.');
  return site;
}
function intakeView(
  id: string,
  raw: FirebaseFirestore.DocumentData,
  photo: string | null = null,
) {
  const p = normalizePatient(id, raw);
  return {
    id,
    displayId: p.displayId ?? id,
    name: p.name,
    age: p.age,
    sex: p.sex,
    mobile: p.mobile || '',
    photo: photo ?? p.photo ?? null,
  };
}
function deviceView(d: FirebaseFirestore.QueryDocumentSnapshot) {
  const known = d.get('last_state'),
    at = d.get('last_state_at');
  return {
    id: d.id,
    name: d.get('name'),
    site: d.get('site'),
    state:
      ['Saved locally', 'Accepted by gateway', 'Synced to cloud'].includes(known) && at
        ? known
        : 'Unknown',
    at: typeof at === 'string' ? at : at?.toDate?.().toISOString() || null,
  };
}
export async function operations(staff: Staff) {
  if (fullAdmin(staff)) {
    const [sites, patientDocs, scopeDocs, devices] = await Promise.all([
      db().collection('sites').orderBy('name').get(),
      allDocuments(db().collection('patients')),
      allDocuments(db().collection('patient_scopes')),
      db().collection('devices').orderBy('name').get(),
    ]);
    const portraits = await Promise.all(
      patientDocs.map(async (d) => {
        try {
          return latestPortrait(d.id, await originals(d.id))?.url ?? null;
        } catch {
          return null;
        }
      }),
    );
    const siteList = sites.docs.map((s) => ({ id: s.id, name: s.get('name') })),
      allSiteIds = siteList.map((s) => s.id),
      scopes = new Map(scopeDocs.map((d) => [d.id, (d.get('sites') as string[] | undefined) ?? []]));
    const patients = patientDocs.map((d, index) => {
      const recorded = [
        ...(scopes.get(d.id) ?? []),
        ...(typeof d.get('registration_site') === 'string' ? [d.get('registration_site') as string] : []),
      ].filter((s) => allSiteIds.includes(s));
      const ordered = [...new Set([...recorded, ...allSiteIds])];
      return { ...intakeView(d.id, d.data(), portraits[index]), sites: ordered };
    });
    await logAccess(staff.uid, 'intake.list', 'all_sites');
    return {
      sites: siteList,
      patients,
      devices: devices.docs.filter((d) => !d.get('retired')).map(deviceView),
    };
  }
  if (!staff.sites.length) return { sites: [], patients: [], devices: [] };
  const [sites, scope, devices] = await Promise.all([
    db().getAll(...staff.sites.map((s) => db().collection('sites').doc(s))),
    db().collection('patient_scopes').where('sites', 'array-contains-any', staff.sites).get(),
    db().collection('devices').where('assigned', '==', staff.uid).get(),
  ]);
  const patients = [];
  for (let i = 0; i < scope.size; i += 50) {
    const group = scope.docs.slice(i, i + 50);
    const docs = await db().getAll(...group.map((d) => db().collection('patients').doc(d.id)));
    const portraits = await Promise.all(
      docs.map(async (d) => {
        if (!d.exists) return null;
        try {
          return (
            latestPortrait(
              d.id,
              await originals(d.id),
              (_sid, siteId) => !siteId || (typeof siteId === 'string' && staff.sites.includes(siteId)),
            )?.url ?? null
          );
        } catch {
          return null;
        }
      }),
    );
    for (const [j, d] of docs.entries())
      if (d.exists)
        patients.push({
          ...intakeView(d.id, d.data()!, portraits[j]),
          sites: (group[j].get('sites') as string[]).filter((s) => staff.sites.includes(s)),
        });
  }
  await logAccess(staff.uid, 'intake.list', 'assigned_sites');
  return {
    sites: sites.filter((s) => s.exists).map((s) => ({ id: s.id, name: s.get('name') })),
    patients,
    devices: devices.docs
      .filter((d) => !d.get('retired') && staff.sites.includes(d.get('site')))
      .map(deviceView),
  };
}

export async function cachedOperations(staff: Staff) {
  const [opsVer, accessVer] = await Promise.all([
    cacheVersion('operations'),
    cacheVersion('access'),
  ]);
  const keyName = `ops:${opsVer}:${accessVer}:${staff.uid}:${staff.revision}`;
  const { value, hit } = await cachedJson(keyName, 12, () => operations(staff));
  if (hit)
    await logAccess(staff.uid, 'intake.list', fullAdmin(staff) ? 'all_sites' : 'assigned_sites');
  return value;
}
export async function saveIntake(staff: Staff, input: Record<string, unknown>) {
  const admin = fullAdmin(staff),
    site = await permitted(staff, input.site);
  let values;
  try {
    values = validatePatientInput({
      name: field(input.name, 'patient name', 80),
      age: input.age as number,
      sex: field(input.sex, 'sex', 30),
      ...(input.mobile || input.action === 'register'
        ? { mobile_number: field(input.mobile, 'mobile number', 32) }
        : {}),
      created_by: staff.name,
    });
  } catch (error) {
    return reject(
      400,
      'invalid',
      error instanceof Error ? error.message : 'Review the patient details.',
    );
  }
  if (input.action === 'register') {
    const now = new Date(),
      counter = db().collection('registration_counters').doc(registrationPrefix(now));
    const request = db().collection('intake_requests').doc(key(input.requestId));
    const registered = await db().runTransaction(async (tx) => {
      const previous = await tx.get(request);
      const digest = createHash('sha256')
        .update(JSON.stringify([staff.uid, site, values]))
        .digest('hex');
      if (previous.exists) {
        if (previous.get('digest') !== digest)
          reject(409, 'conflict', 'This registration request has changed.');
        return { id: previous.get('patient') as string };
      }
      const sequence = ((await tx.get(counter)).get('value') ?? 0) + 1;
      const profile = createPatientProfile(values, sequence, now),
        id = profile.patient_id;
      tx.create(db().collection('patients').doc(id), {
        ...profile,
        registration_site: site,
        created_by_uid: staff.uid,
      });
      tx.set(counter, { value: sequence, patient_id: id });
      tx.create(db().collection('patient_scopes').doc(id), { sites: [site] });
      tx.create(request, { patient: id, digest });
      audit(tx, staff.uid, 'intake.register', id);
      return { id };
    });
    await invalidatePatientCache(registered.id);
    return registered;
  }
  if (input.action !== 'edit') reject(400, 'invalid', 'Unknown intake action.');
  const id = key(input.patient),
    ref = db().collection('patients').doc(id),
    change = ref.collection('profile_changes').doc();
  const before = input.original as Record<string, unknown> | undefined;
  if (!before) reject(400, 'invalid', 'Reload the original profile before editing.');
  const edited = await db().runTransaction(async (tx) => {
    const [p, access] = await tx.getAll(ref, db().collection('patient_scopes').doc(id));
    if (!p.exists || (!admin && !access.get('sites')?.includes(site)) || p.get('image_uploads_closed'))
      reject(404, 'missing', 'Intake record unavailable.');
    const current = intakeView(id, p.data()!),
      patch: Record<string, unknown> = {},
      fields: string[] = [];
    const draft = {
      name: values.name,
      age: values.age,
      sex: values.sex,
      mobile: values.mobile_number || '',
    };
    for (const k of ['name', 'age', 'sex', 'mobile'] as const) {
      if (draft[k] === before[k] || draft[k] === current[k]) continue;
      if (before[k] !== current[k])
        reject(409, 'conflict', 'This field was edited by another staff member. Reload the profile.');
      const prop = k === 'mobile' ? 'mobile_number' : k;
      fields.push(prop);
      patch['profile_edits.' + prop] = draft[k];
    }
    if (fields.length) {
      tx.update(ref, {
        ...patch,
        'profile_edits.edited_by': staff.name,
        'profile_edits.edited_by_uid': staff.uid,
        'profile_edits.edited_at': FieldValue.serverTimestamp(),
        'profile_edits.edit_id': change.id,
      });
      tx.create(change, {
        patient_id: id,
        site_id: site,
        fields,
        operator: staff.name,
        actor_uid: staff.uid,
        edited_at: FieldValue.serverTimestamp(),
      });
      audit(tx, staff.uid, 'intake.edit', id);
    }
    return { id, changed: fields.length > 0 };
  });
  if (edited.changed) await invalidatePatientCache(id);
  return { id };
}
export async function attach(staff: Staff, form: FormData, portraitOnly = false) {
  const patient = key(form.get('patient')),
    kind = form.get('kind'),
    admin = fullAdmin(staff);
  const directPortrait = portraitOnly || staff.role === 'doctor';
  if (directPortrait && (kind !== 'portrait' || form.get('consent') !== 'confirmed'))
    reject(400, 'invalid', 'Confirm permission to add a profile photo.');
  const site = directPortrait
    ? await portraitSite(staff, patient)
    : await permitted(staff, form.get('site'));
  const sid = form.get('session') ? key(form.get('session')) : '',
    caption = field(form.get('caption'), 'caption', 200, true);
  const reference = directPortrait
      ? 'Portrait consent confirmed by staff'
      : field(form.get('reference'), 'media authorization reference', 160),
    captured = field(form.get('captured'), 'capture time', 40, true);
  if (captured && !Number.isFinite(Date.parse(captured)))
    reject(400, 'invalid', 'Invalid capture time.');
  const blob = form.get('file'),
    id = key(form.get('requestId'));
  if (
    !/^[a-f0-9-]{36}$/.test(id) ||
    !(blob instanceof File) ||
    !blob.size ||
    blob.size > 8 * 1024 * 1024 ||
    !['portrait', 'prescription', 'injury'].includes(String(kind))
  )
    reject(400, 'invalid', 'Select a JPEG, PNG or WebP image up to 8 MiB.');
  if (kind === 'portrait' && sid) reject(400, 'invalid', 'A portrait belongs to the patient profile.');
  const ref = db().collection('patient_scopes').doc(patient),
    record = db().collection('patients').doc(patient);
  const [scope, p, visit, recordedSession] = await Promise.all([
    ref.get(),
    record.get(),
    sid ? ref.collection('visits').doc(sid).get() : null,
    sid && admin ? record.collection('sessions').doc(sid).get() : null,
  ]);
  if (
    !p.exists ||
    p.get('image_uploads_closed') ||
    (!directPortrait && !admin && !scope.get('sites')?.includes(site)) ||
    (sid &&
      (admin
        ? (!visit?.exists && !recordedSession?.exists) || (visit?.exists && visit.get('site') !== site)
        : visit?.get('site') !== site))
  )
    reject(404, 'missing', 'The patient or visit is unavailable at this site.');
  let body = Buffer.from(await blob.arrayBuffer());
  const part = form.get('part');
  const total = Number(form.get('size'));
  const stage = bucket().file('staff-intake-parts/' + patient + '/' + staff.uid + '/' + id);
  if (part) {
    const half = Math.ceil(total / 2);
    if (
      (part !== 'first' && part !== 'last') ||
      !Number.isInteger(total) ||
      total <= 4 * 1024 * 1024 ||
      total > 8 * 1024 * 1024 ||
      body.length !== (part === 'first' ? half : total - half)
    )
      reject(400, 'invalid', 'The image upload is incomplete.');
    const signature = createHash('sha256')
      .update(JSON.stringify([site, kind, sid, caption, captured, reference, total, blob.type]))
      .digest('hex');
    if (part === 'first') {
      const digest = createHash('sha256').update(body).digest('hex');
      try {
        await stage.save(body, {
          resumable: false,
          preconditionOpts: { ifGenerationMatch: 0 },
          metadata: {
            contentType: 'application/octet-stream',
            cacheControl: 'private, no-store',
            metadata: { signature, digest },
          },
        });
      } catch (error) {
        if (Number((error as { code?: number }).code) !== 412) throw error;
        const [existing] = await stage.getMetadata();
        if (existing.metadata?.signature !== signature || existing.metadata?.digest !== digest)
          reject(409, 'conflict', 'This upload has changed. Choose the image again.');
      }
      return { saved: false };
    }
    const [first] = await stage.getMetadata();
    if (Number(first.size) !== half || first.metadata?.signature !== signature)
      reject(409, 'conflict', 'Restart this image upload.');
    const [bytes] = await bucket().file(stage.name, { generation: first.generation }).download();
    body = Buffer.concat([bytes, body]);
  }
  const sourceType = detectImageType(body);
  if (!sourceType || sourceType !== blob.type)
    reject(400, 'invalid', 'The image format does not match its contents.');
  const sourceDigest = createHash('sha256').update(body).digest('hex');
  let storedBytes: Buffer = body,
    storedType: string = sourceType;
  if (form.get('preserveOriginal') !== '1' && hasCompleteImageContainer(body, sourceType)) {
    try {
      storedBytes = await encodePatientWebp(body, {
        width: kind === 'portrait' ? 1024 : 2048,
      });
      storedType = 'image/webp';
    } catch {
      storedBytes = body;
      storedType = sourceType;
    }
  }
  const digest = createHash('sha256').update(storedBytes).digest('hex'),
    object = bucket().file('patients/' + patient + '/images/' + id);
  const metadata = {
    kind: String(kind),
    ...(site ? { site_id: site } : {}),
    session_id: sid,
    caption,
    captured_at: captured,
    operator: staff.name,
    actor_uid: staff.uid,
    sha256: digest,
    source_sha256: sourceDigest,
    source_content_type: sourceType,
    authorization_reference: reference,
  };
  await logAccess(staff.uid, 'media.attach', patient);
  try {
    await object.save(storedBytes, {
      resumable: false,
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: storedType, cacheControl: 'private, no-store', metadata },
    });
  } catch (e) {
    if (!(e instanceof Error && 'code' in e && Number(e.code) === 412)) throw e;
    const [saved] = await object.getMetadata();
    if (
      Object.entries(metadata)
        .filter(([k]) => k !== 'sha256')
        .some(([k, v]) => saved.metadata?.[k] !== v)
    )
      reject(409, 'conflict', 'This image request has different contents.');
  }
  if (part === 'last') await stage.delete({ ignoreNotFound: true });
  await invalidatePatientCache(patient);
  return { saved: true };
}
