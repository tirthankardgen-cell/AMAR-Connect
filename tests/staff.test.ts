import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostedStaffReady } from '../src/server/hosted-staff.mjs';
import {
  accessMode,
  doctorProfile,
  fullAdmin,
  intakeRoles,
  requestRole,
  needsPhone,
  STAFF_PHONE_MFA_ENABLED,
  staffTitle,
  membership,
  eligible,
  privateDestination,
  portalNames,
  recordSite,
  reviewRoles,
  signInPortal,
  visitPermission,
  type Grant,
  type Staff,
} from '../src/lib/staff.ts';
const staff: Staff = {
  uid: 'doc',
  role: 'doctor',
  status: 'active',
  sites: ['a'],
  email: 'test@example.invalid',
  name: 'Doctor',
  registration: 'REG',
  council: 'Council',
  specialty: 'General practice',
  revision: 1,
};
test('hosted previews require their own database, bucket, auth tenant and service accounts', () => {
  const project = 'immortals-3';
  function configuration(staging: boolean) {
    const account = (purpose: string) => JSON.stringify({
      project_id: project, private_key: 'fixture',
      client_email: `immortals-web-${staging ? 'stage' : 'prod'}-${purpose}@${project}.iam.gserviceaccount.com`,
    });
    return {
      VERCEL_ENV: staging ? 'preview' : 'production', NEXT_PUBLIC_FIREBASE_PROJECT_ID: project,
      STAFF_FIREBASE_PROJECT_ID: project, STAFF_FIRESTORE_DATABASE_ID: staging ? 'staff-staging' : '(default)',
      STAFF_STORAGE_BUCKET: staging ? project + '-staff-staging' : project + '.firebasestorage.app',
      STAFF_AUTH_TENANT_ID: staging ? 'staff-staging-fixture' : '',
      STAFF_IDENTITY_CREDENTIALS: account('auth'), STAFF_RECORDS_CREDENTIALS: account('records'),
    };
  }
  const prod = configuration(false), preview = configuration(true);
  assert.ok(hostedStaffReady(prod));
  assert.ok(hostedStaffReady(preview));
  for (const key of ['VERCEL_ENV', 'STAFF_FIRESTORE_DATABASE_ID', 'STAFF_STORAGE_BUCKET',
    'STAFF_AUTH_TENANT_ID', 'STAFF_IDENTITY_CREDENTIALS', 'STAFF_RECORDS_CREDENTIALS'] as const) {
    assert.equal(hostedStaffReady({ ...preview, [key]: prod[key] }), false, key);
    assert.equal(hostedStaffReady({ ...prod, [key]: preview[key] }), false, key);
  }
});
const grant: Grant = {
  id: 'g',
  site: 'a',
  patient: 'p',
  target: 'site:a',
  sections: ['readings'],
  visits: ['one'],
  allVisits: false,
  export: false,
  revoked: false,
  starts: 100,
  expires: 200,
  reference: 'authorization',
};
test('doctor profile has distinct, bounded professional fields', () => {
  assert.throws(() => doctorProfile({ name: 'Clinician' }, 'doctor'));
  assert.equal(doctorProfile(staff, 'doctor').registration, 'REG');
});
test('a self-request cannot select administration or change the detailed sign-in policy', () => {
  assert.throws(() => requestRole('super_admin'));
  assert.throws(() => requestRole('unrecognized'));
  assert.equal(requestRole('clinical_expert').role, 'doctor');
  assert.equal(STAFF_PHONE_MFA_ENABLED, false);
  assert.equal(needsPhone('doctor'), false);
  assert.equal(needsPhone('super_admin'), false);
  assert.equal(needsPhone('super_admin', true), false);
  assert.equal(needsPhone('doctor', true, true), false);
  assert.equal(needsPhone('doctor', false, true), true);
  assert.equal(needsPhone('super_admin', true, true), true);
  assert.equal(doctorProfile({name:'Applicant'}, 'doctor', true).registration, '');
});
test('clinical experts share the clinical approval gate and centre users retain intake scope', () => {
  const expert = { ...staff, ...membership('clinical_expert') };
  assert.equal(expert.role, 'doctor');
  assert.equal(staffTitle(expert), 'clinical_expert');
  assert.equal(staffTitle(staff), 'doctor');
  assert.equal(accessMode({ ...expert, status: 'pending' }, []), 'denied');
  assert.equal(accessMode(expert, [grant]), 'granted');
  const operator = { ...expert, ...membership('device_operator') };
  assert.equal(accessMode(operator, []), 'denied');
  assert.equal(staffTitle(operator), 'device_operator');
});
test('site and personal grants require current membership, time and consent', () => {
  assert.ok(eligible(grant, staff, 199));
  assert.ok(eligible({ ...grant, target: 'staff:doc' }, staff, 150));
  for (const g of [
    { ...grant, site: 'b' },
    { ...grant, revoked: true },
    { ...grant, target: 'staff:other' },
    { ...grant, expires: 149 },
  ])
    assert.equal(eligible(g, staff, 150), false);
  assert.equal(eligible(grant, { ...staff, role: 'device_operator' }, 150), false);
  assert.equal(eligible(grant, { ...staff, status: 'pending' }, 150), false);
});
test('a super admin reviews any current grant for oversight, whatever the target or site', () => {
  const admin = { ...staff, role: 'super_admin' as const, sites: [] };
  assert.ok(eligible(grant, admin, 150));
  assert.ok(eligible({ ...grant, site: 'b', target: 'site:b' }, admin, 150));
  assert.equal(eligible({ ...grant, revoked: true }, admin, 150), false);
  assert.equal(eligible({ ...grant, expires: 150 }, admin, 150), false);
  assert.equal(eligible(grant, { ...admin, status: 'disabled' }, 150), false);
  assert.equal(fullAdmin(admin), true);
  assert.equal(fullAdmin({ ...admin, status: 'pending' }), false);
  assert.equal(fullAdmin({ ...admin, status: 'disabled' }), false);
  assert.equal(fullAdmin(staff), false);
  assert.equal(fullAdmin({ ...staff, role: 'device_operator' }), false);
  assert.deepEqual(reviewRoles, ['doctor', 'super_admin']);
  assert.deepEqual(intakeRoles, ['device_operator', 'super_admin']);
});
test('an approved doctor reads every registered patient and a grant narrows one record', () => {
  assert.equal(accessMode(staff, []), 'full');
  assert.equal(accessMode(staff, [grant]), 'granted');
  assert.equal(accessMode({ ...staff, status: 'pending' }, []), 'denied');
  assert.equal(accessMode({ ...staff, role: 'device_operator' }, []), 'denied');
  assert.equal(accessMode({ ...staff, role: 'super_admin' }, []), 'full');
  assert.equal(accessMode({ ...staff, role: 'super_admin' }, [grant]), 'full');
  assert.equal(accessMode({ ...staff, role: 'super_admin', status: 'disabled' }, []), 'denied');
});
test('an all-visits grant covers sessions without a per-session site mapping', () => {
  const verified = new Map([['verified', 'b']]);
  assert.equal(recordSite(['a'], verified, ['a'], 'capture'), 'a');
  assert.equal(recordSite(['a', 'b'], new Map(), ['a'], 'capture'), 'a');
  assert.equal(recordSite(['a'], verified, ['a'], 'verified'), 'b');
  assert.equal(recordSite(['a', 'b'], new Map(), [], 'capture'), undefined);
  assert.equal(recordSite(['a'], new Map(), [], 'capture', 'a'), 'a');
  assert.equal(recordSite(['a'], new Map(), [], 'capture', 'b'), undefined);
});
test('a limited visit grant holds unscoped, other-site and unauthorized record types', () => {
  assert.ok(visitPermission([grant], 'a', 'one', 'readings'));
  for (const site of ['b', undefined])
    assert.equal(visitPermission([grant], site, 'one', 'readings'), false);
  assert.equal(visitPermission([grant], 'a', 'two', 'readings'), false);
  assert.equal(visitPermission([grant], 'a', 'one', 'images'), false);
  assert.equal(visitPermission([grant], 'a', 'one', 'readings', true), false);
});
test('portal names follow the selected membership or the requested workspace', () => {
  assert.equal(portalNames[signInPortal(null, '/dashboard/admin')], 'AMAR Command');
  assert.equal(portalNames[signInPortal(null, '/dashboard/operations')], 'AMAR Centre');
  assert.equal(portalNames[signInPortal(null, '/dashboard/patients')], 'AMAR Clinical');
  assert.equal(signInPortal('doctor', '/dashboard/admin'), 'doctor');
});
test('sign-in destinations retain only private workspace routes', () => {
  assert.equal(
    privateDestination('/dashboard/patients/one?section=history'),
    '/dashboard/patients/one?section=history',
  );
  for (const dest of [
    '//elsewhere.example/dashboard',
    '/login',
    'https://elsewhere.example/',
    '/dashboard/../about',
    '/dashboardish',
  ])
    assert.equal(privateDestination(dest), '/dashboard');
});
