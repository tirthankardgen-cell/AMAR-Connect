import { FieldValue } from 'firebase-admin/firestore';
import { db } from './firebase.ts';
import { invalidateAccessCache } from './redis.ts';
import { audit, changeStaff, issueInvite, listStaff, revokeInvitation } from './staff.ts';
import {
  field,
  key,
  keys,
  reject,
  sections,
  type Grant,
  type Section,
  type Staff,
} from '../lib/staff.ts';

export async function adminOverview() {
  const [staff, sites, devices, grants, events] = await Promise.all([
    listStaff(),
    db().collection('sites').orderBy('name').get(),
    db().collection('devices').orderBy('name').get(),
    db().collection('patient_grants').orderBy('createdAt', 'desc').get(),
    db().collection('staff_audit').orderBy('at', 'desc').limit(75).get(),
  ]);
  return {
    ...staff,
    sites: sites.docs.map((d) => ({ id: d.id, name: d.get('name') })),
    devices: devices.docs.map((d) => ({
      id: d.id,
      name: d.get('name'),
      site: d.get('site'),
      assigned: d.get('assigned'),
      retired: !!d.get('retired'),
    })),
    grants: grants.docs.map((d) => ({
      id: d.id,
      patient: d.get('patient'),
      site: d.get('site'),
      target: d.get('target'),
      revoked: d.get('revoked'),
      expires: d.get('expires'),
      sections: (d.get('sections') as Section[] | undefined) ?? [],
      allVisits: d.get('allVisits') === true,
    })),
    events: events.docs.map((d) => ({
      id: d.id,
      action: d.get('action'),
      actor: d.get('actor'),
      subject: d.get('subject'),
      outcome: d.get('outcome'),
      at: d.get('at')?.toMillis() ?? null,
    })),
  };
}
export async function adminChange(actor: Staff, input: Record<string, unknown>) {
  switch (input.action) {
    case 'invite':
      return { invite: await issueInvite(actor.uid, input) };
    case 'revokeInvite':
      await revokeInvitation(actor, input.email);
      break;
    case 'reviewRequest':
    case 'membership':
      await changeStaff(actor, input);
      break;
    case 'site': {
      const id = key(input.id),
        name = field(input.name, 'clinic or camp name');
      await db().runTransaction(async (tx) => {
        tx.set(
          db().collection('sites').doc(id),
          { name, updatedAt: FieldValue.serverTimestamp() },
          { merge: true },
        );
        audit(tx, actor.uid, 'site.save', id);
      });
      break;
    }
    case 'device': {
      const id = key(input.id),
        site = key(input.site),
        name = field(input.name, 'device name'),
        assigned = input.assigned ? key(input.assigned) : null;
      await db().runTransaction(async (tx) => {
        if (!(await tx.get(db().collection('sites').doc(site))).exists)
          reject(400, 'invalid', 'Choose a registered site.');
        if (assigned) {
          const user = (await tx.get(db().collection('staff').doc(assigned))).data();
          if (user?.role !== 'device_operator' || user.status !== 'active' || !user.sites.includes(site))
            reject(400, 'invalid', 'Choose an active operator at this site.');
        }
        tx.set(
          db().collection('devices').doc(id),
          {
            name,
            site,
            assigned,
            retired: input.retired === true,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        audit(tx, actor.uid, 'device.save', id);
      });
      break;
    }
    case 'grant':
      return { id: await addGrant(actor, input) };
    case 'revokeGrant': {
      const ref = db().collection('patient_grants').doc(key(input.id));
      let revokedPatient: string | undefined;
      await db().runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) reject(404, 'missing', 'Grant unavailable.');
        revokedPatient = typeof snap.get('patient') === 'string' ? snap.get('patient') : undefined;
        tx.update(ref, { revoked: true, revokedAt: FieldValue.serverTimestamp() });
        audit(tx, actor.uid, 'grant.revoke', ref.id);
      });
      await invalidateAccessCache(revokedPatient);
      return { saved: true };
    }
    default:
      reject(400, 'invalid', 'Unknown administrative action.');
  }
  await invalidateAccessCache();
  return { saved: true };
}
async function addGrant(actor: Staff, input: Record<string, unknown>) {
  const patient = key(input.patient),
    site = key(input.site),
    doctor = input.doctor ? key(input.doctor) : null;
  const allowed = keys(input.sections) as Section[],
    visits = keys(input.visits || [], 100),
    allVisits = input.allVisits === true;
  const expires = Number(input.expires),
    starts = Number(input.starts ?? Date.now()),
    reference = field(input.reference, 'authorization reference', 160);
  if (
    !allowed.length ||
    !allowed.every((s) => sections.includes(s)) ||
    (!allVisits && !visits.length) ||
    !Number.isFinite(starts) ||
    !Number.isFinite(expires) ||
    expires <= Math.max(starts, Date.now())
  )
    reject(
      400,
      'invalid',
      'Review the sections, visit scope and authorization dates.',
    );
  const ref = db().collection('patient_grants').doc(),
    scope = db().collection('patient_scopes').doc(patient);
  const grant: Grant = {
    id: ref.id,
    patient,
    site,
    target: doctor ? 'staff:' + doctor : 'site:' + site,
    sections: allowed,
    visits,
    allVisits,
    export: input.export !== false,
    starts,
    expires,
    revoked: false,
    reference,
  };
  await db().runTransaction(async (tx) => {
    const [p, s] = await tx.getAll(
      db().collection('patients').doc(patient),
      db().collection('sites').doc(site),
    );
    if (!p.exists || !s.exists) reject(400, 'invalid', 'Check the patient and site identifiers.');
    if (doctor) {
      const member = (await tx.get(db().collection('staff').doc(doctor))).data();
      if (member?.status !== 'active' || member.role !== 'doctor' || !member.sites.includes(site))
        reject(400, 'invalid', 'Choose an approved clinician for this site.');
    }
    const refs = visits.map((v) => scope.collection('visits').doc(v));
    const prior = refs.length ? await tx.getAll(...refs) : [];
    if (prior.some((r) => r.exists && r.get('site') !== site))
      reject(409, 'conflict', 'A verified visit already belongs to a different site.');
    tx.set(scope, { sites: FieldValue.arrayUnion(site) }, { merge: true });
    for (const r of refs) tx.set(r, { site, verifiedBy: actor.uid, reference });
    tx.create(ref, { ...grant, approvedBy: actor.uid, createdAt: FieldValue.serverTimestamp() });
    audit(tx, actor.uid, 'grant.create', ref.id);
  });
  await invalidateAccessCache(patient);
  return ref.id;
}
