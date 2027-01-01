import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { initializeTestEnvironment, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, deleteDoc, setLogLevel } from 'firebase/firestore';
import { ref, listAll, getBytes, uploadBytes } from 'firebase/storage';
import { deleteApp, getApps } from 'firebase-admin/app';
import { db, bucket, staffAuth } from '../src/server/firebase.ts';
import {
  bootstrapExistingAdmin,
  issueInvite,
  invitation,
  startSession,
  endSession,
  requireSession,
  changeStaff,
  revokeInvitation,
} from '../src/server/staff.ts';
import { adminChange } from '../src/server/administration.ts';
import { clinicalRecord, directory, imageBytes } from '../src/server/clinical.ts';
import { attach, saveIntake, operations } from '../src/server/operations.ts';
const project = 'demo-immortals',
  host = 'http://127.0.0.1:9099',
  suffix = randomUUID().slice(0, 8);
const password = 'Fictional-only-' + randomUUID();
const id = (s) => s + '-' + suffix;
const email = (s) => id(s) + '@example.invalid';
let rules, admin, doctor, operator, doctorCookie, first, second;
const rejectCode = (fn, code) => assert.rejects(fn, (e) => e.code === code);
async function authCall(path, body) {
  const r = await fetch(host + '/identitytoolkit.googleapis.com/' + path + '?key=fictional', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await r.json();
  if (!r.ok) throw Error('Emulator auth request failed: ' + (data.error?.message || r.status));
  return data;
}
async function idToken(address) {
  const signed = await authCall('v1/accounts:signInWithPassword', {
    email: address,
    password,
    returnSecureToken: true,
  });
  if (signed.idToken) return signed.idToken;
  const challenge = {
    mfaPendingCredential: signed.mfaPendingCredential,
    mfaEnrollmentId: signed.mfaInfo[0].mfaEnrollmentId,
  };
  const start = await authCall('v2/accounts/mfaSignIn:start', { ...challenge, phoneSignInInfo: {} });
  const codes = await (
    await fetch(host + '/emulator/v1/projects/' + project + '/verificationCodes')
  ).json();
  const { sessionInfo } = start.phoneResponseInfo,
    code = codes.verificationCodes.find((v) => v.sessionInfo === sessionInfo);
  assert.ok(code);
  return (
    await authCall('v2/accounts/mfaSignIn:finalize', {
      mfaPendingCredential: challenge.mfaPendingCredential,
      phoneVerificationInfo: { sessionInfo, code: code.code },
    })
  ).idToken;
}
async function makeUser(address, n, verified = true) {
  return staffAuth().createUser({
    email: address,
    password,
    emailVerified: verified,
    ...(n
      ? { multiFactor: { enrolledFactors: [{ factorId: 'phone', phoneNumber: '+16505550' + n }] } }
      : {}),
  });
}
const professional = {
  name: 'Fictional clinician',
  specialty: 'General medicine',
  registration: 'TEST-001',
  council: 'Fictional medical council',
};
const adminFields = { ...professional, name: 'Fictional administrator' };
const siteA = id('clinic-a'),
  siteB = id('clinic-b'),
  all = ['profile', 'readings', 'care', 'transcripts', 'images'];
before(async () => {
  assert.equal(process.env.FIRESTORE_EMULATOR_HOST?.replace('localhost', '127.0.0.1'), '127.0.0.1:8085');
  assert.equal(
    process.env.FIREBASE_AUTH_EMULATOR_HOST?.replace('localhost', '127.0.0.1'),
    '127.0.0.1:9099',
  );
  assert.equal(
    process.env.FIREBASE_STORAGE_EMULATOR_HOST?.replace('localhost', '127.0.0.1'),
    '127.0.0.1:9199',
  );
  Object.assign(process.env, {
    STAFF_FIREBASE_PROJECT_ID: project,
    STAFF_STORAGE_BUCKET: project + '.appspot.com',
    GCLOUD_PROJECT: project,
  });
  setLogLevel('silent');
  rules = await initializeTestEnvironment({
    projectId: project,
    firestore: { host: '127.0.0.1', port: 8085, rules: readFileSync('firestore.rules', 'utf8') },
    storage: { host: '127.0.0.1', port: 9199, rules: readFileSync('storage.rules', 'utf8') },
  });
  await staffAuth()
    .projectConfigManager()
    .updateProjectConfig({ multiFactorConfig: { state: 'DISABLED', factorIds: [] } });
  await db().doc('staff_setup/first_admin').delete();
  const token = await issueInvite(null, { email: email('admin'), role: 'super_admin', sites: [] });
  await makeUser(email('admin'), '101');
  admin = (await startSession({ ...adminFields, idToken: await idToken(email('admin')), invite: token }))
    .staff;
  await adminChange(admin, { action: 'site', id: siteA, name: 'Fictional clinic A' });
  await adminChange(admin, { action: 'site', id: siteB, name: 'Fictional clinic B' });
});
after(async () => {
  await rules?.cleanup();
  await Promise.all(getApps().map((a) => deleteApp(a)));
});
test('existing-account bootstrap binds the verified owner once and refuses a different identity', async () => {
  const other = await makeUser(email('bootstrap-other'), null);
  await rejectCode(() => bootstrapExistingAdmin(admin.email, other.uid), 'bootstrap');
  await rejectCode(() => bootstrapExistingAdmin(other.email, other.uid), 'bootstrap');
  await bootstrapExistingAdmin(admin.email, admin.uid);
  await bootstrapExistingAdmin(admin.email, admin.uid);
  assert.equal((await db().doc('staff_setup/first_admin').get()).get('uid'), admin.uid);
  const audit = await db().collection('staff_audit').where('action', '==', 'staff.bootstrap_existing').get();
  assert.equal(audit.docs.filter((doc) => doc.get('subject') === admin.uid).length, 1);
});
test('an issuer failure cannot record a successful sign-in', async (t) => {
  const signIns = db().collection('staff_audit').where('action', '==', 'staff.sign_in');
  const before = (await signIns.get()).size;
  const token = await idToken(admin.email);
  t.mock.method(staffAuth(), 'createSessionCookie', async () => { throw Error('Fictional issuer failure'); });
  await assert.rejects(() => startSession({ idToken: token }), /Fictional issuer failure/);
  assert.equal((await signIns.get()).size, before);
});
test('choosing a login checks the verified membership and preserves its role', async () => {
  const token = await idToken(admin.email);
  await rejectCode(() => startSession({ idToken: token, loginRole: 'device_operator' }), 'login_role');
  assert.equal((await startSession({ idToken: token, loginRole: 'super_admin' })).staff.role, 'super_admin');
});
test('session renewal checks current membership, original authentication and explicit sign-out', async (t) => {
  const address = email('returning');
  await makeUser(address);
  const token = await idToken(address);
  await rejectCode(() => startSession({ idToken: token, action: 'resume' }), 'denied');
  const { staff } = await startSession({ idToken: token, action: 'request', title: 'doctor', name: 'Sample' });
  const verified = await staffAuth().verifyIdToken(token, true);
  const earlier = verified.auth_time - 86400;
  t.mock.method(staffAuth(), 'verifyIdToken', async () => ({ ...verified, auth_time: earlier }));
  await rejectCode(() => startSession({ idToken: token }), 'signin');
  const renewed = await startSession({ idToken: token, action: 'resume' });
  assert.equal((await requireSession(renewed.cookie)).uid, staff.uid);
  await endSession(renewed.cookie);
  await rejectCode(() => requireSession(renewed.cookie), 'denied');
  await db().doc('staff/' + staff.uid).update({ sessionsInvalidBefore: Date.now() });
  await rejectCode(() => startSession({ idToken: token, action: 'resume' }), 'denied');
});
test('direct patient, doctor, grant, audit, counter and original access is closed, including signed-in browsers', async () => {
  for (const context of [
    rules.unauthenticatedContext(),
    rules.authenticatedContext(id('client'), { role: 'super_admin' }),
  ]) {
    const store = context.firestore();
    for (const path of [
      'patients/example',
      'patients/example/transcripts/t',
      'staff/example',
      'staff_invitations/example',
      'patient_grants/example',
      'staff_audit/example',
      'registration_counters/example',
    ]) {
      await assertFails(getDoc(doc(store, path)));
      await assertFails(setDoc(doc(store, path), { value: 1 }));
      await assertFails(deleteDoc(doc(store, path)));
    }
    const storage = context.storage('gs://' + project + '.appspot.com'),
      object = ref(storage, 'patients/example/images/one');
    await assertFails(listAll(ref(storage, 'patients/example/images')));
    await assertFails(uploadBytes(object, new Uint8Array([1])));
    await assertFails(getBytes(object));
  }
});
test('invitations require the verified matching work email, then clinician approval without SMS 2FA', async () => {
  const address = email('doctor'),
    invite = await issueInvite(admin.uid, { email: address, role: 'doctor', sites: [siteA] });
  const wrong = await makeUser(email('uninvited'), null);
  await rejectCode(() => startSession({ ...professional, invite, idToken: wrong.uid }), 'signin');
  await rejectCode(
    async () => startSession({ ...professional, invite, idToken: await idToken(email('uninvited')) }),
    'denied',
  );
  const user = await makeUser(address, null, false);
  await rejectCode(
    async () => startSession({ ...professional, idToken: await idToken(address), invite }),
    'verify_email',
  );
  await staffAuth().updateUser(user.uid, { emailVerified: true });
  const result = await startSession({
    ...professional,
    idToken: await idToken(address),
    invite,
    role: 'super_admin',
    sites: [siteB],
  });
  assert.equal(result.staff.role, 'doctor');
  assert.deepEqual(result.staff.sites, [siteA]);
  assert.equal(result.staff.status, 'pending');
  assert.equal(result.staff.registration, 'TEST-001');
  await rejectCode(() => requireSession(result.cookie, 'doctor'), 'denied');
  await rejectCode(() => invitation(address, invite), 'invitation');
  await changeStaff(admin, {
    uid: user.uid,
    revision: 1,
    role: 'doctor',
    status: 'active',
    sites: [siteA],
    verification: 'Synthetic credential verification',
  });
  doctorCookie = result.cookie;
  doctor = await requireSession(doctorCookie, 'doctor');
  assert.equal(doctor.status, 'active');
  await rejectCode(
    () => issueInvite(admin.uid, { email: address, role: 'doctor', sites: [siteA] }),
    'exists',
  );
});
test('operator intake retries are idempotent and attributed, with scoped corrections and device status', async () => {
  const address = email('operator'),
    invite = await issueInvite(admin.uid, { email: address, role: 'device_operator', sites: [siteA] });
  await makeUser(address, null);
  const { cookie } = await startSession({
    name: 'Fictional operator',
    idToken: await idToken(address),
    invite,
  });
  operator = await requireSession(cookie, 'device_operator');
  await rejectCode(() => requireSession(cookie, 'doctor'), 'denied');
  const values = {
    action: 'register',
    site: siteA,
    name: 'Fixture One',
    mobile: '+12025550102',
    age: 30,
    sex: 'Other',
    requestId: randomUUID(),
  };
  [first, second] = await Promise.all([
    saveIntake(operator, values),
    saveIntake(operator, { ...values, name: 'Fixture Two', requestId: randomUUID() }),
  ]);
  assert.notEqual(first.id, second.id);
  assert.equal((await saveIntake(operator, values)).id, first.id);
  await assert.rejects(() => saveIntake(operator, { ...values, site: siteB }));
  let data = (await db().collection('patients').doc(first.id).get()).data();
  assert.equal(data.created_by_uid, operator.uid);
  const original = { name: data.name, age: data.age, sex: data.sex, mobile: data.mobile_number };
  await saveIntake(operator, {
    ...values,
    action: 'edit',
    patient: first.id,
    name: 'Fixture corrected',
    original,
  });
  data = (await db().collection('patients').doc(first.id).get()).data();
  assert.equal(data.name, original.name);
  assert.equal(data.profile_edits.name, 'Fixture corrected');
  await adminChange(admin, {
    action: 'device',
    id: id('dev-a'),
    site: siteA,
    name: 'Assigned unit',
    assigned: operator.uid,
  });
  const view = await operations(operator);
  assert.ok(view.patients.some((p) => p.id === first.id));
  assert.equal(view.devices[0].state, 'Unknown');
  assert.equal(view.patients[0].notes, undefined);
});
// Other test runs may already have populated more than one page of the shared emulator.
async function directoryEntry(staff, patient) {
  let cursor = '';
  do {
    const page = await directory(staff, cursor);
    const entry = page.rows.find(row => row.patient.id === patient);
    if (entry) return entry;
    cursor = page.next;
  } while (cursor);
  return undefined;
}
test('site consent, visit scope, original media, PDF release and revocation govern all clinical reads', async () => {
  const patient = first.id,
    p = db().collection('patients').doc(patient);
  await p.collection('sessions').doc('s1').set({ patient_id: patient, monitoring_session_id: 's1' });
  await p
    .collection('readings')
    .doc('r1')
    .set({
      patient_id: patient,
      monitoring_session_id: 's1',
      timestamp: '2026-11-11T12:00:00Z',
      sensors: { mlx: { values: { object_c: 32 } } },
    });
  await p
    .collection('transcripts')
    .doc('t1')
    .set({
      patient_id: patient,
      monitoring_session_id: 's1',
      segments: [{ text: 'Fictional transcript', speaker_id: 'Speaker 1' }],
    });
  const png = readFileSync('public/favicon.png');
  const img = bucket().file('patients/' + patient + '/images/original');
  await img.save(png, {
    resumable: false,
    metadata: {
      contentType: 'image/png',
      metadata: { kind: 'injury', session_id: 's1', caption: 'Fixture image' },
    },
  });
  const base = {
    action: 'grant',
    patient,
    site: siteA,
    visits: ['s1'],
    allVisits: true,
    sections: all,
    export: true,
    reference: 'Fictional consent',
    expires: Date.now() + 86400000,
  };
  const g = await adminChange(admin, base);
  assert.ok(await directoryEntry(doctor, patient));
  const report = await clinicalRecord(doctor, patient);
  assert.equal(report.canExport, true);
  assert.equal(
    report.report.visits.flatMap((v) => v.transcripts)[0].segments[0].text,
    'Fictional transcript',
  );
  assert.equal(report.report.visits.flatMap((v) => v.images).length, 1);
  assert.deepEqual(
    Buffer.from(await (await imageBytes(doctor, patient, 'original')).arrayBuffer()),
    png,
  );
  const unknown = p.collection('transcripts').doc('uncertain-site');
  await unknown.set({
    patient_id: patient,
    monitoring_session_id: 's1',
    site_id: 'unverified-site',
    segments: [{ text: 'Held for site verification' }],
  });
  const held = await clinicalRecord(doctor, patient);
  assert.equal(held.canExport, true);
  assert.equal(held.report.visits.flatMap((v) => v.transcripts).length, 1);
  await unknown.delete();
  await p
    .collection('readings')
    .doc('other-site')
    .set({
      patient_id: patient,
      monitoring_session_id: 's2',
      timestamp: '2026-12-01T00:00:00Z',
      sensors: { mlx: { values: { object_c: 40 } } },
    });
  await adminChange(admin, { ...base, site: siteB, visits: ['s2'], export: false });
  const restricted = await clinicalRecord(doctor, patient);
  assert.equal(restricted.canExport, true);
  assert.ok(!restricted.report.visits.some((v) => v.id === 's2'));
  const restrictedExport = await clinicalRecord(doctor, patient, true);
  assert.ok(!restrictedExport.report.visits.some((v) => v.id === 's2'));
  assert.equal((await directoryEntry(doctor, patient)).latest.id, 'r1');
  await adminChange(admin, { action: 'revokeGrant', id: g.id });
  await rejectCode(() => clinicalRecord(doctor, patient), 'missing');
  await rejectCode(() => clinicalRecord(doctor, patient, true), 'missing');
  await rejectCode(() => imageBytes(doctor, patient, 'original'), 'missing');
  assert.equal(await directoryEntry(doctor, patient), undefined);
  const limited = await adminChange(admin, {
    ...base,
    sections: ['transcripts'],
    allVisits: false,
    export: false,
  });
  const speech = await clinicalRecord(doctor, patient, true);
  assert.equal(speech.canExport, true);
  assert.equal(speech.report.visits.flatMap((v) => v.readings).length, 0);
  assert.equal(speech.report.patient.mobile, null);
  assert.equal(speech.report.visits.flatMap((v) => v.transcripts).length, 0);
  assert.equal((await clinicalRecord(doctor, patient)).report.visits.flatMap(v => v.transcripts).length, 1);
  await rejectCode(() => imageBytes(doctor, patient, 'original'), 'missing');
  await adminChange(admin, { action: 'revokeGrant', id: limited.id });
});
test('an operator can retry both halves of a large original and keep its attribution', async () => {
  const bytes = Buffer.alloc(4 * 1024 * 1024 + 123),
    prefix = readFileSync('public/favicon.png');
  prefix.copy(bytes);
  const half = Math.ceil(bytes.length / 2),
    requestId = randomUUID();
  async function upload(part) {
    const form = new FormData();
    for (const [k, v] of Object.entries({
      patient: first.id,
      site: siteA,
      kind: 'injury',
      reference: 'Fictional authorization',
      part,
      size: String(bytes.length),
      requestId,
    }))
      form.set(k, v);
    form.set(
      'file',
      new Blob([part === 'first' ? bytes.subarray(0, half) : bytes.subarray(half)], {
        type: 'image/png',
      }),
      'image',
    );
    return attach(operator, form);
  }
  await upload('first');
  await upload('first');
  await upload('last');
  await upload('first');
  await upload('last');
  const saved = bucket().file('patients/' + first.id + '/images/' + requestId);
  assert.deepEqual((await saved.download())[0], bytes);
  assert.equal((await saved.getMetadata())[0].metadata.actor_uid, operator.uid);
  assert.equal(
    (
      await bucket()
        .file('staff-intake-parts/' + first.id + '/' + operator.uid + '/' + requestId)
        .exists()
    )[0],
    false,
  );
});
test('verified staff request access without enrollment and wait for an administrator', async () => {
  for (const title of ['doctor', 'clinical_expert', 'device_operator']) {
    const address = email('request-' + title);
    await makeUser(address, null);
    const token = await idToken(address);
    await rejectCode(() => startSession({ idToken: token }), 'request_access');
    await rejectCode(() => startSession({ idToken: token, action: 'request', title: 'super_admin' }), 'invalid');
    const result = await startSession({ idToken: token, action: 'request', name: 'Sample applicant', title });
    const applicant = result.staff;
    assert.equal(applicant.status, 'pending');
    assert.equal(applicant.expert, title === 'clinical_expert');
    assert.deepEqual(applicant.sites, []);
    await rejectCode(() => requireSession(result.cookie, applicant.role), 'denied');
    const review = {action:'reviewRequest',uid:applicant.uid,decision:'approve',site:siteA,revision:1};
    await adminChange(admin, review);
    await rejectCode(() => adminChange(admin, review), 'conflict');
    const approved = await requireSession(result.cookie, applicant.role);
    assert.equal(approved.status,'active');
    assert.deepEqual(approved.sites,[siteA]);
    assert.equal((await startSession({idToken:token})).staff.status, 'active');
  }
  const address = email('declined');
  await makeUser(address, null);
  const r = await startSession({ idToken: await idToken(address), action:'request', title:'doctor', name:'Sample applicant' });
  await adminChange(admin,{ action:'reviewRequest', uid:r.staff.uid, decision:'decline', revision:1 });
  await rejectCode(() => requireSession(r.cookie), 'denied');
});
test('editing a profile adds a consented portrait without creating a visit', async () => {
  const patient = second.id;
  const before = await clinicalRecord(doctor, patient);
  const form = new FormData();
  form.set('patient', patient);
  form.set('kind', 'portrait');
  form.set('requestId', randomUUID());
  form.set('file', new File([readFileSync('public/favicon.png')], 'fixture.png', {type:'image/png'}));
  await rejectCode(() => attach(doctor, form), 'invalid');
  form.set('consent','confirmed');
  await attach(doctor, form);
  await attach(doctor, form);
  const updated = await clinicalRecord(doctor, patient);
  assert.ok(updated.report.patient.photo.endsWith(form.get('requestId')));
  assert.equal(updated.report.patient.photoOperator, doctor.name);
  const dirEntry = await directoryEntry(doctor, patient);
  assert.equal(dirEntry.patient.photo, updated.report.patient.photo);
  const savedPortrait = bucket().file('patients/' + patient + '/images/' + form.get('requestId'));
  assert.equal((await savedPortrait.getMetadata())[0].contentType, 'image/webp');
  const webpResp = await imageBytes(doctor, patient, form.get('requestId'), { webp: true, width: 96 });
  assert.equal(webpResp.headers.get('content-type'), 'image/webp');
  form.set('requestId', randomUUID());
  await attach(doctor, form);
  const replaced = await clinicalRecord(doctor, patient);
  assert.equal(replaced.report.pastPortraits.length, 1);
  assert.equal(replaced.report.visits.length, before.report.visits.length);
});
test('doctors, clinical experts, centre users and administrators can all download authorized PDF reports', async () => {
  const gwId = id('gateway-patient'),
    gw = db().collection('patients').doc(gwId);
  await gw.set({
    patient_id: gwId,
    name: 'Gateway Fixture',
    age: 42,
    sex: 'Female',
    profile_details: { photo_url: 'https://legacy.example.invalid/photo.jpg' },
  });
  await gw.collection('sessions').doc('s-gw').set({ patient_id: gwId, monitoring_session_id: 's-gw' });
  await gw.collection('readings').doc('r-gw').set({
    patient_id: gwId,
    monitoring_session_id: 's-gw',
    timestamp: '2026-12-20T10:00:00Z',
    sensors: { mlx: { values: { object_c: 37 } } },
  });
  await gw.collection('transcripts').doc('t-gw').set({
    patient_id: gwId,
    monitoring_session_id: 's-gw',
    segments: [{ text: 'Gateway speech fixture', speaker_id: 'Speaker 1' }],
  });
  const docView = await clinicalRecord(doctor, gwId);
  assert.equal(docView.canExport, true);
  const docExport = await clinicalRecord(doctor, gwId, true);
  assert.equal(docExport.canExport, true);
  assert.equal(docExport.report.visits.length, 1);

  const expertAddr = email('expert-export');
  await makeUser(expertAddr, null);
  const expertReq = await startSession({
    idToken: await idToken(expertAddr),
    action: 'request',
    name: 'Sample clinical expert',
    title: 'clinical_expert',
  });
  await adminChange(admin, {
    action: 'reviewRequest',
    uid: expertReq.staff.uid,
    decision: 'approve',
    site: siteA,
    revision: 1,
  });
  const expert = await requireSession(expertReq.cookie, 'doctor');
  const expertExport = await clinicalRecord(expert, gwId, true);
  assert.equal(expertExport.canExport, true);

  await rejectCode(() => clinicalRecord(operator, first.id, false), 'denied');
  const opFirstExport = await clinicalRecord(operator, first.id, true);
  assert.equal(opFirstExport.canExport, true);
  assert.ok(opFirstExport.report.visits.some((v) => v.id === 's1'));
  assert.ok(!opFirstExport.report.visits.some((v) => v.id === 's2'));
  assert.deepEqual(
    Buffer.from(await (await imageBytes(operator, first.id, 'original')).arrayBuffer()),
    readFileSync('public/favicon.png'),
  );
  const opGwExport = await clinicalRecord(operator, gwId, true);
  assert.equal(opGwExport.canExport, true);
  const otherSitePatient = await saveIntake(admin, {
    action: 'register',
    site: siteB,
    name: 'Clinic B Only',
    mobile: '+12025550199',
    age: 29,
    sex: 'Male',
    requestId: randomUUID(),
  });
  await rejectCode(() => clinicalRecord(operator, otherSitePatient.id, true), 'missing');
  await rejectCode(() => imageBytes(operator, otherSitePatient.id, 'original'), 'missing');

  const adminView = await clinicalRecord(admin, gwId);
  assert.equal(adminView.canExport, true);
  assert.equal(adminView.canUploadPortrait, true);
  const exported = await clinicalRecord(admin, gwId, true);
  assert.equal(exported.canExport, true);
  assert.equal(exported.report.visits.length, 1);

  const multiSiteExport = await clinicalRecord(admin, first.id, true);
  assert.equal(multiSiteExport.canExport, true);
  assert.equal(multiSiteExport.canUploadPortrait, true);
  assert.ok(multiSiteExport.report.visits.some((v) => v.id === 's1'));
  assert.ok(multiSiteExport.report.visits.some((v) => v.id === 's2'));

  const portrait = new FormData();
  portrait.set('patient', first.id);
  portrait.set('kind', 'portrait');
  portrait.set('consent', 'confirmed');
  portrait.set('requestId', randomUUID());
  portrait.set('file', new File([readFileSync('public/favicon.png')], 'admin-portrait.png', { type: 'image/png' }));
  await attach(admin, portrait, true);

  const overview = await operations(admin);
  assert.ok(overview.sites.some((s) => s.id === siteA) && overview.sites.some((s) => s.id === siteB));
  assert.ok(overview.patients.some((p) => p.id === gwId && p.sites.includes(siteA)));
  assert.ok(overview.patients.some((p) => p.id === first.id && p.photo?.endsWith(portrait.get('requestId'))));
  assert.ok(overview.devices.length >= 1);

  await saveIntake(admin, {
    action: 'edit',
    site: siteA,
    patient: gwId,
    name: 'Gateway Fixture Edited',
    age: 43,
    sex: 'Female',
    mobile: '',
    original: { name: 'Gateway Fixture', age: 42, sex: 'Female', mobile: '' },
  });
  const prescription = new FormData();
  prescription.set('patient', gwId);
  prescription.set('site', siteA);
  prescription.set('session', 's-gw');
  prescription.set('kind', 'prescription');
  prescription.set('reference', 'Administrative attachment');
  prescription.set('requestId', randomUUID());
  prescription.set('file', new File([readFileSync('public/favicon.png')], 'rx.png', { type: 'image/png' }));
  await attach(admin, prescription);
  const afterRx = await clinicalRecord(admin, gwId, true);
  assert.equal(afterRx.report.patient.name, 'Gateway Fixture Edited');
  assert.equal(afterRx.report.visits.flatMap((v) => v.images).length, 0);
  assert.equal((await clinicalRecord(admin, gwId)).report.visits.flatMap(v => v.images).length, 1);
});
test('expired or cancelled invitations and disabled doctor sessions do not grant access', async () => {
  const emailAddr = email('expired'),
    token = await issueInvite(admin.uid, { email: emailAddr, role: 'doctor', sites: [siteA] });
  const [ref] = (await db().collection('staff_invitations').where('email', '==', emailAddr).get()).docs;
  await ref.ref.update({ expires: Date.now() - 1 });
  await rejectCode(() => invitation(emailAddr, token), 'invitation');
  const next = await issueInvite(admin.uid, { email: emailAddr, role: 'doctor', sites: [siteA] });
  await revokeInvitation(admin, emailAddr);
  await rejectCode(() => invitation(emailAddr, next), 'invitation');
  await changeStaff(doctor, { ...doctor, name: 'Fictional new name' }, true);
  await rejectCode(() => requireSession(doctorCookie, 'doctor'), 'denied');
  const changed = await requireSession(doctorCookie);
  assert.equal(changed.status, 'pending');
  await changeStaff(admin, {
    uid: doctor.uid,
    revision: changed.revision,
    status: 'disabled',
    role: 'doctor',
    sites: [siteA],
  });
  await rejectCode(() => requireSession(doctorCookie), 'denied');
  const audit = await db().collection('staff_audit').where('action', '==', 'report.release').get();
  assert.ok(audit.docs.some((d) => d.get('outcome') === 'allowed'));
});
