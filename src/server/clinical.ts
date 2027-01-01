import { FieldPath, type Query, type DocumentData } from 'firebase-admin/firestore';
import { db, bucket } from './firebase.ts';
import { logAccess } from './staff.ts';
import { cacheVersion, cachedBytes, cachedJson } from './redis.ts';
import { encodePatientWebp } from './webp.ts';
import {
  accessMode,
  eligible,
  fullAdmin,
  key,
  recordSite,
  reject,
  sections,
  visitPermission,
  type Staff,
  type Grant,
  type Section,
} from '../lib/staff.ts';
import {
  normalizePatient,
  normalizeReading,
  normalizeTranscript,
  type Patient,
} from '../lib/model.ts';
import {
  buildVisits,
  hasMeasurements,
  normalizeCare,
  normalizeProfileChange,
  normalizeSession,
} from '../lib/patient-history.ts';
import type { PatientImage } from '../lib/patient-images.ts';
import type { RecordView } from '../lib/clinical.ts';

async function documents(query: Query<DocumentData>) {
  const ordered = query.orderBy(FieldPath.documentId()),
    rows: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  let page = await ordered.limit(100).get();
  while (page.size) {
    rows.push(...page.docs);
    if (page.size < 100) break;
    page = await ordered
      .startAfter(page.docs[page.size - 1])
      .limit(100)
      .get();
  }
  return rows;
}
function appliesTo(staff: Staff, grant: Grant) {
  return grant.target === 'staff:' + staff.uid || staff.sites.some(site => grant.target === 'site:' + site);
}
async function grantsFor(staff: Staff, patient: string) {
  const query = db().collection('patient_grants').where('patient', '==', key(patient));
  const all = (await documents(query)).map(d => d.data() as Grant);
  const current = all.filter(g => eligible(g, staff));
  // A revoked or expired scope cannot revert to the no-grant default.
  if (staff.role === 'doctor' && !current.length && all.some(g => appliesTo(staff, g))) {
    await logAccess(staff.uid, 'record.read', patient, 'denied');
    reject(404, 'missing', 'This patient record is unavailable.');
  }
  return current;
}
// One query for every grant that can bind this account, instead of a query per
// patient. Super admins read everything, so they need no grants at all.
async function staffGrants(staff: Staff) {
  const byPatient = new Map<string, Grant[]>();
  if (staff.role === 'super_admin') return byPatient;
  const targets = ['staff:' + staff.uid, ...staff.sites.map((s) => 'site:' + s)];
  const snapshot = await db()
    .collection('patient_grants')
    .where('target', 'in', targets)
    .get();
  for (const doc of snapshot.docs) {
    const grant = doc.data() as Grant;
    if (!byPatient.has(grant.patient)) byPatient.set(grant.patient, []);
    if (!eligible(grant, staff)) continue;
    byPatient.set(grant.patient, [...(byPatient.get(grant.patient) ?? []), grant]);
  }
  return byPatient;
}
async function clinicalGrants(staff: Staff, patient: string) {
  const grants = await grantsFor(staff, patient);
  if (accessMode(staff, grants) === 'denied') {
    await logAccess(staff.uid, 'record.read', patient, 'denied');
    reject(404, 'missing', 'This patient record is unavailable.');
  }
  return grants;
}
async function context(patient: string, staffGrants: Grant[]) {
  const p = db().collection('patients').doc(key(patient)),
    s = db().collection('patient_scopes').doc(patient);
  const [profile, scope, visits] = await Promise.all([
    p.get(),
    s.get(),
    documents(s.collection('visits')),
  ]);
  const raw = profile.data(),
    recorded: string[] = scope.get('sites') || [],
    sites = recorded.length
      ? recorded
      : raw?.registration_site
        ? [raw.registration_site as string]
        : [];
  if (!raw || (raw.patient_id && raw.patient_id !== patient))
    reject(404, 'missing', 'This patient record is unavailable.');
  const verified = new Map(visits.map((v) => [v.id, v.get('site') as string]));
  const allVisits = staffGrants.filter((g) => g.allVisits).map((g) => g.site);
  const siteOf = (session: string | null, source?: unknown) =>
    recordSite(sites, verified, allVisits, session, source);
  return { p, raw, sites, siteOf };
}
function patientFields(id: string, raw: DocumentData, detail: boolean): Patient {
  const p = normalizePatient(id, raw);
  if (!detail)
    return { ...normalizePatient(id, { name: p.name, patient_id: id, device_id: p.deviceId ?? undefined }), displayId: p.displayId };
  return { ...p, photo: null };
}
export async function directory(staff: Staff, after: string) {
  // Owner direction: every registered patient is available to active clinical
  // staff. Grants narrow a record and govern export; they are not a listing
  // filter. Device registration never gates a patient record.
  //
  // Speed: the page query, one grant query and one batched latest-capture read
  // cover the normal case. Scope documents are read only for a patient that an
  // explicit grant restricts, so a whole page costs a handful of round trips.
  let query: Query<DocumentData> = db()
    .collection('patients')
    .orderBy(FieldPath.documentId());
  if (after) query = query.startAfter(key(after));
  const limit = 10,
    page = await query.limit(limit).get();
  if (!page.size) return { rows: [], next: null };
  const [grants, latest, portraits] = await Promise.all([
    staffGrants(staff),
    Promise.all(page.docs.map((d) => d.ref.collection('monitoring').doc('latest').get())),
    Promise.all(
      page.docs.map(async (d) => {
        try {
          return await originals(d.id);
        } catch {
          return [];
        }
      }),
    ),
  ]);
  const rows = [];
  for (const [i, doc] of page.docs.entries()) {
    const id = doc.id,
      own = grants.get(id) ?? [],
      mode = accessMode(staff, own);
    if (mode === 'denied' || (grants.has(id) && !own.length)) continue;
    const restricted = mode === 'granted';
    let ctx: Awaited<ReturnType<typeof context>> | null = null;
    if (restricted) {
      try {
        ctx = await context(id, own);
      } catch (e) {
        if (e instanceof Error && 'status' in e && e.status === 404) continue;
        throw e;
      }
      if (!own.some((g) => ctx!.sites.includes(g.site))) continue;
    }
    function summaryOf(snapshot: FirebaseFirestore.DocumentSnapshot) {
      const data = snapshot.data();
      if (!data) return null;
      const sid = data.monitoring_session_id ?? null;
      if (restricted && !visitPermission(own, ctx!.siteOf(sid, data.site_id), sid, 'readings')) return null;
      const reading = normalizeReading(id, snapshot.id, data);
      return reading && hasMeasurements(reading) ? reading : null;
    }
    let summary = summaryOf(latest[i]);
    if (!summary && (!restricted || own.some(g => g.sections.includes('readings')))) {
      // Gateways before monitoring/latest stored only immutable captures. Page until a visible reading.
      const saved = await Promise.all(['captured_at','timestamp'].map(async field => {
        const history = doc.ref.collection('readings').orderBy(field, 'desc');
        let batch = await history.limit(10).get();
        while (batch.size) {
          for (const item of batch.docs) {
            const value = summaryOf(item);
            if (value) return value;
          }
          if (batch.size < 10) break;
          batch = await history.startAfter(batch.docs[batch.size - 1]).limit(10).get();
        }
        return null;
      }));
      summary = saved.sort((a,b) => (b?.capturedAt ?? -Infinity) - (a?.capturedAt ?? -Infinity)).find(Boolean) ?? null;
    }
    const profile =
      !restricted ||
      own.some((g) => ctx!.sites.includes(g.site) && g.sections.includes('profile'));
    const canSeeImages =
      !restricted ||
      own.some((g) => ctx!.sites.includes(g.site) && g.sections.includes('images'));
    const patient = patientFields(id, doc.data()!, profile);
    if (profile && canSeeImages) {
      const portrait = latestPortrait(
        id,
        portraits[i],
        restricted ? (sid, source) => visitPermission(own, ctx!.siteOf(sid, source), sid, 'images') : () => true,
      );
      if (portrait) {
        patient.photo = portrait.url;
        patient.photoOperator = portrait.operator;
      } else {
        const legacy = normalizePatient(id, doc.data()!).photo;
        if (legacy) patient.photo = legacy;
      }
    }
    rows.push({
      patient,
      latest: summary ? { ...summary, tab: undefined, waveforms: {} } : null,
    });
  }
  await logAccess(staff.uid, 'directory.read', 'registered_patients');
  return { rows, next: page.size === limit ? page.docs[page.size - 1].id : null };
}

export async function cachedDirectory(staff: Staff, after: string) {
  const [dirVer, accessVer] = await Promise.all([
    cacheVersion('directory'),
    cacheVersion('access'),
  ]);
  const keyName = `dir:${dirVer}:${accessVer}:${staff.uid}:${staff.revision}:${after || 'root'}`;
  const { value, hit } = await cachedJson(keyName, 12, () => directory(staff, after));
  if (hit) await logAccess(staff.uid, 'directory.read', 'registered_patients');
  return value;
}
function editableSite(staff: Staff, grants: Grant[], ctx: Awaited<ReturnType<typeof context>>) {
  const site = ctx.siteOf(null, ctx.raw.registration_site);
  if (fullAdmin(staff)) return site ?? ctx.sites[0] ?? '';
  if (accessMode(staff, grants) === 'full') {
    if (!site && ctx.sites.length) return null;
    return site ?? '';
  }
  return site && visitPermission(grants, site, null, 'profile') &&
    visitPermission(grants, site, null, 'images') ? site : null;
}
function operatorPermitted(staff: Staff, sites: string[]) {
  return (
    staff.status === 'active' &&
    staff.role === 'device_operator' &&
    staff.sites.length > 0 &&
    (!sites.length || sites.some((s) => staff.sites.includes(s)))
  );
}
export async function portraitSite(staff: Staff, patient: string) {
  const grants = await clinicalGrants(staff, patient);
  const site = editableSite(staff, grants, await context(patient, grants));
  if (site === null) reject(403, 'scope', 'This record needs profile and image access at a confirmed site.');
  return site;
}
export async function originals(patient: string) {
  const prefix = 'patients/' + patient + '/images/';
  const [files] = await bucket().getFiles({ prefix });
  return files.filter((f) => !f.name.slice(prefix.length).includes('/'));
}
export function latestPortrait(
  patient: string,
  files: Awaited<ReturnType<typeof originals>>,
  permitted: (sessionId: string | null, siteId: unknown) => boolean = () => true,
): PatientImage | null {
  const portraits: PatientImage[] = [];
  for (const file of files) {
    const m = file.metadata.metadata ?? {},
      info = mediaInfo(patient, file.name.split('/').at(-1)!, m, file.metadata.updated);
    if (!info || info.kind !== 'portrait' || !permitted(info.sessionId, m.site_id)) continue;
    portraits.push(info);
  }
  portraits.sort((a, b) => b.uploadedAt - a.uploadedAt);
  return portraits[0] ?? null;
}
function mediaInfo(
  patient: string,
  name: string,
  m: Record<string, unknown>,
  updated: unknown,
): PatientImage | null {
  const kind = m.kind;
  if (kind !== 'portrait' && kind !== 'injury' && kind !== 'prescription' && kind !== 'image')
    return null;
  const label = {
    portrait: 'Patient photograph',
    injury: 'Injury image',
    prescription: 'Prescription',
    image: 'Visit image',
  }[kind];
  const at = Date.parse(String(m.captured_at || ''));
  return {
    url: '/api/staff/media/' + encodeURIComponent(patient) + '/' + encodeURIComponent(name),
    patientId: patient,
    kind,
    label: label + (m.caption ? ' · ' + m.caption : ''),
    sessionId: (typeof m.session_id === 'string' && m.session_id) || null,
    operator: typeof m.operator === 'string' ? m.operator : null,
    at: Number.isFinite(at) ? at : null,
    uploadedAt: Date.parse(String(updated)) || 0,
  };
}
export async function imageBytes(
  staff: Staff,
  patient: string,
  name: string,
  options: { webp?: boolean; width?: number } = {},
) {
  key(name);
  const operator = staff.role === 'device_operator';
  const grants = operator ? [] : await clinicalGrants(staff, patient),
    ctx = await context(patient, grants),
    full = operator ? operatorPermitted(staff, ctx.sites) : accessMode(staff, grants) === 'full';
  if (operator && !full) {
    await logAccess(staff.uid, 'media.read', patient, 'denied');
    reject(404, 'missing', 'Image unavailable.');
  }
  if (!full && !grants.some((g) => g.sections.includes('images')))
    reject(404, 'missing', 'Image unavailable.');
  const file = bucket().file('patients/' + patient + '/images/' + name);
  const [metadata] = await file.getMetadata(),
    m = metadata.metadata ?? {},
    info = mediaInfo(patient, name, m, metadata.updated),
    imageSite = info ? ctx.siteOf(info.sessionId, m.site_id) : undefined;
  if (
    !info ||
    (operator && imageSite && !staff.sites.includes(imageSite)) ||
    (!full && !visitPermission(grants, imageSite, info.sessionId, 'images'))
  ) {
    await logAccess(staff.uid, 'media.read', patient, 'denied');
    reject(404, 'missing', 'Image unavailable.');
  }
  const sourceType = metadata.contentType || '';
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(sourceType) ||
    Number(metadata.size) > 16 * 1024 * 1024
  )
    reject(415, 'invalid', 'Image format unavailable.');
  await logAccess(staff.uid, 'media.read', patient);
  const original = bucket().file(file.name, { generation: metadata.generation });
  const requestedWidth =
    options.width && Number.isInteger(options.width) && options.width >= 32
      ? Math.min(options.width, 2048)
      : undefined;
  const convertToWebp =
    options.webp === true && (sourceType !== 'image/webp' || requestedWidth !== undefined);
  const cacheKey = `media:${patient}:${name}:${metadata.generation ?? metadata.updated ?? '0'}:${convertToWebp ? 'webp' : 'orig'}:${requestedWidth ?? 'full'}`;
  let contentType = convertToWebp ? 'image/webp' : sourceType;
  const { bytes } = await cachedBytes(cacheKey, 600, async () => {
    const [raw] = await original.download();
    if (!convertToWebp) return raw;
    try {
      return await encodePatientWebp(raw, { width: requestedWidth });
    } catch {
      contentType = sourceType;
      return raw;
    }
  });
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      Vary: 'Cookie, Accept',
    },
  });
}
export async function clinicalRecord(
  staff: Staff,
  patient: string,
  exporting = false,
): Promise<RecordView> {
  const operator = staff.role === 'device_operator';
  if (operator && !exporting)
    reject(403, 'denied', 'This account does not have access to the requested workspace.');
  const grants = operator ? [] : await clinicalGrants(staff, patient),
    ctx = await context(patient, grants);
  if (operator && !operatorPermitted(staff, ctx.sites)) {
    await logAccess(staff.uid, 'report.release', patient, 'denied');
    reject(404, 'missing', 'This patient record is unavailable.');
  }
  const full = operator || accessMode(staff, grants) === 'full',
    siteGrants = grants.filter((g) => ctx.sites.includes(g.site));
  if (!full && !siteGrants.length) reject(404, 'missing', 'This patient record is unavailable.');
  const operatorSiteOk = (sid: string | null, source?: unknown) => {
    if (!operator) return true;
    const site = ctx.siteOf(sid, source);
    return !site || staff.sites.includes(site);
  };
  const profile = patientFields(
    patient,
    ctx.raw,
    full || siteGrants.some((g) => g.sections.includes('profile')),
  );
  const allowed = (d: DocumentData, sid: string | null, kind: Section) => {
    if (!operatorSiteOk(sid, d.site_id)) return false;
    const site = ctx.siteOf(sid, d.site_id);
    return full || visitPermission(siteGrants, site, sid, kind);
  };
  const [sr, rr, tr, cr, pr, latest, files] = await Promise.all([
    documents(ctx.p.collection('sessions')),
    documents(ctx.p.collection('readings')),
    exporting ? [] : documents(ctx.p.collection('transcripts')),
    exporting ? [] : documents(ctx.p.collection('care_events')),
    exporting ? [] : documents(ctx.p.collection('profile_changes')),
    ctx.p.collection('monitoring').doc('latest').get(),
    !exporting && (full || siteGrants.some((g) => g.sections.includes('images')))
      ? originals(patient)
      : Promise.resolve([]),
  ]);
  const visits = sr.flatMap((doc) => {
    const d = doc.data(),
      site = ctx.siteOf(doc.id, d.site_id);
    if (!operatorSiteOk(doc.id, d.site_id)) return [];
    const visible =
      full || sections.some((s) => visitPermission(siteGrants, site, doc.id, s));
    const value = visible ? normalizeSession(patient, doc.id, { ...d, image_references: [] }) : null;
    return value ? [value] : [];
  });
  function reading(doc: FirebaseFirestore.DocumentSnapshot) {
    const d = doc.data();
    if (!d) return null;
    const sid = d.monitoring_session_id ?? null;
    if (!operatorSiteOk(sid, d.site_id)) return null;
    const isNote = ['input', 'note'].includes(d.module2?.kind);
    const data = normalizeReading(patient, doc.id, d);
    if (!data) return null;
    if (exporting) return allowed(d, sid, 'readings') ? { ...data, tab: undefined } : null;
    if (full) return data;
    if (
      isNote &&
      allowed(d, sid, 'care') &&
      !visitPermission(siteGrants, ctx.siteOf(sid, d.site_id), sid, 'readings')
    )
      return { ...data, sensors: {}, units: {}, waveforms: {}, derivedVitals: undefined };
    if (!allowed(d, sid, 'readings')) return null;
    if (data.tab && !visitPermission(siteGrants, ctx.siteOf(sid, d.site_id), sid, 'care'))
      return { ...data, tab: undefined };
    return data;
  }
  const history = rr.flatMap((d) => reading(d) ?? []),
    newest = reading(latest);
  const transcripts = tr.flatMap((doc) => {
    const d = doc.data();
    return allowed(d, d.monitoring_session_id ?? null, 'transcripts')
      ? (normalizeTranscript(patient, doc.id, d) ?? [])
      : [];
  });
  const care = cr.flatMap((doc) => {
    const d = doc.data();
    return allowed(d, d.monitoring_session_id ?? null, 'care')
      ? (normalizeCare(patient, doc.id, d) ?? [])
      : [];
  });
  const media: PatientImage[] = [];
  for (const file of files) {
    const m = file.metadata.metadata ?? {},
      info = mediaInfo(patient, file.name.split('/').at(-1)!, m, file.metadata.updated);
    if (!info || !operatorSiteOk(info.sessionId, m.site_id)) continue;
    const site = ctx.siteOf(info.sessionId, m.site_id);
    if (full || visitPermission(siteGrants, site, info.sessionId, 'images')) media.push(info);
  }
  media.sort((a,b) => (b.kind === 'portrait' ? b.uploadedAt : b.at ?? b.uploadedAt) -
    (a.kind === 'portrait' ? a.uploadedAt : a.at ?? a.uploadedAt));
  const portrait = media.find((i) => i.kind === 'portrait');
  if (portrait) {
    profile.photo = portrait.url;
    profile.photoOperator = portrait.operator;
  } else if (!exporting && (full || siteGrants.some((g) => g.sections.includes('profile') && g.sections.includes('images')))) {
    const legacy = normalizePatient(patient, ctx.raw).photo;
    if (legacy) profile.photo = legacy;
  }
  const changes = pr
    .flatMap((doc) => {
      const d = doc.data();
      return allowed(d, null, 'profile') ? (normalizeProfileChange(patient, doc.id, d) ?? []) : [];
    })
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  await logAccess(staff.uid, exporting ? 'report.release' : 'record.read', patient);
  return {
    report: {
      patient: profile,
      visits: buildVisits(patient, visits, history, newest, transcripts, care, media),
      profileChanges: changes,
      pastPortraits: media.filter(image => image.kind === 'portrait' && image !== portrait),
      preview: false,
    },
    canExport: true,
    canUploadPortrait: !operator && editableSite(staff, grants, ctx) !== null,
  };
}

export async function cachedClinicalRecord(
  staff: Staff,
  patient: string,
  exporting = false,
): Promise<RecordView> {
  if (exporting) return clinicalRecord(staff, patient, true);
  const id = key(patient);
  const [patientVer, accessVer] = await Promise.all([
    cacheVersion(`patient:${id}`),
    cacheVersion('access'),
  ]);
  const keyName = `rec:${patientVer}:${accessVer}:${staff.uid}:${staff.revision}:${id}`;
  const { value, hit } = await cachedJson(keyName, 12, () => clinicalRecord(staff, id, false));
  if (hit) await logAccess(staff.uid, 'record.read', id);
  return value;
}
