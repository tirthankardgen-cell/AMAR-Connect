import { FieldValue } from 'firebase-admin/firestore';
import { bucket, db } from './firebase.ts';
import { invalidatePatientCache } from './redis.ts';
import { audit, logAccess } from './staff.ts';
import { field, key, reject, type Staff } from '../lib/staff.ts';
import { normalizePatient } from '../lib/model.ts';
import { profileEdits, validatePatientInput } from '../lib/patient-profile.ts';

// Clinical edits and deletion are open to the reviewed clinical roles. Routes
// already restrict callers; this is a defensive check for direct use.
function clinicalOnly(staff: Staff) {
  if (staff.status !== 'active' || (staff.role !== 'doctor' && staff.role !== 'super_admin'))
    reject(404, 'missing', 'This patient record is unavailable.');
}
export async function editPatient(
  staff: Staff,
  patient: string,
  input: Record<string, unknown>,
) {
  clinicalOnly(staff);
  const id = key(patient),
    before = input.original;
  if (!before || typeof before !== 'object' || Array.isArray(before))
    reject(400, 'invalid', 'Reload the patient before editing.');
  const original = before as Record<string, unknown>;
  let values;
  try {
    values = validatePatientInput({
      name: field(input.name, 'patient name', 80),
      age: Number(input.age),
      sex: field(input.sex, 'sex', 30),
      ...(input.mobile ? { mobile_number: String(input.mobile) } : {}),
    });
  } catch (error) {
    return reject(
      400,
      'invalid',
      error instanceof Error ? error.message : 'Review the patient details.',
    );
  }
  const ref = db().collection('patients').doc(id),
    change = ref.collection('profile_changes').doc();
  const result = await db().runTransaction(async (tx) => {
    const saved = await tx.get(ref);
    if (!saved.exists) reject(404, 'missing', 'This patient record is unavailable.');
    const current = normalizePatient(id, saved.data()!),
      draft = {
        name: values.name,
        age: values.age,
        sex: values.sex,
        mobile: values.mobile_number ?? '',
      };
    if (
      typeof original.name !== 'string' ||
      typeof original.sex !== 'string' ||
      (typeof original.age !== 'number' && original.age !== null) ||
      typeof original.mobile !== 'string'
    )
      reject(400, 'invalid', 'Reload the patient before editing.');
    const edit = profileEdits(
      {
        name: original.name as string,
        age: original.age as number | null,
        sex: original.sex as string,
        mobile: original.mobile as string,
      },
      {
        name: current.name,
        age: current.age,
        sex: current.sex,
        mobile: current.mobile ?? '',
      },
      draft,
    );
    if (edit.conflict)
      reject(409, 'conflict', 'This field was edited by another staff member. Reload the patient.');
    const { patch, fields } = edit;
    if (!fields.length) return { id, changed: false };
    tx.update(ref, {
      ...patch,
      'profile_edits.edited_by': staff.name,
      'profile_edits.edited_by_uid': staff.uid,
      'profile_edits.edited_at': FieldValue.serverTimestamp(),
      'profile_edits.edit_id': change.id,
    });
    tx.create(change, {
      patient_id: id,
      site_id: saved.get('registration_site') || null,
      fields,
      operator: staff.name,
      actor_uid: staff.uid,
      edited_at: FieldValue.serverTimestamp(),
    });
    audit(tx, staff.uid, 'patient.edit', id);
    return { id, changed: true };
  });
  if (result.changed) await invalidatePatientCache(id);
  return { id };
}
async function clearCollection(collection: FirebaseFirestore.CollectionReference) {
  for (;;) {
    const page = await collection.limit(300).get();
    if (!page.size) return;
    const batch = db().batch();
    for (const doc of page.docs) batch.delete(doc.ref);
    await batch.commit();
    if (page.size < 300) return;
  }
}
export async function deletePatient(staff: Staff, patient: string) {
  clinicalOnly(staff);
  const id = key(patient),
    ref = db().collection('patients').doc(id);
  if (!(await ref.get()).exists) reject(404, 'missing', 'This patient record is unavailable.');
  // Record the release before removing the record it refers to.
  await logAccess(staff.uid, 'patient.delete', id);
  for (const name of [
    'monitoring',
    'readings',
    'sessions',
    'transcripts',
    'care_events',
    'profile_changes',
  ])
    await clearCollection(ref.collection(name));
  const scope = db().collection('patient_scopes').doc(id);
  await clearCollection(scope.collection('visits'));
  if ((await scope.get()).exists) await scope.delete();
  const grants = await db().collection('patient_grants').where('patient', '==', id).get();
  if (grants.size) {
    const batch = db().batch();
    for (const doc of grants.docs) batch.delete(doc.ref);
    await batch.commit();
  }
  const [files] = await bucket().getFiles({ prefix: 'patients/' + id + '/' });
  await Promise.all(files.map((file) => file.delete().catch(() => undefined)));
  await ref.delete();
  await invalidatePatientCache(id);
  return { deleted: true };
}
