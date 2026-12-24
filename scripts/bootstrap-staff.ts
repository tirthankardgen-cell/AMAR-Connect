import { bootstrapExistingAdmin, issueInvite } from '../src/server/staff.ts';
import { STAFF_PHONE_MFA_ENABLED } from '../src/lib/staff.ts';
import { projectId, staffAuth } from '../src/server/firebase.ts';
const [email, origin, confirmProject, uid] = process.argv.slice(2);
if (!email || !origin || confirmProject !== projectId())
  throw Error(
    'Usage: node scripts/bootstrap-staff.ts WORK_EMAIL WEBSITE_ORIGIN EXPECTED_FIREBASE_PROJECT [EXISTING_UID]',
  );
const url = new URL('/login', origin);
if (
  url.protocol !== 'https:' &&
  !(projectId().startsWith('demo-') && ['127.0.0.1', 'localhost'].includes(url.hostname))
)
  throw Error('Use the HTTPS staff website origin.');
if (projectId().startsWith('demo-')) {
  const auth = staffAuth();
  if ('projectConfigManager' in auth) {
    await auth.projectConfigManager().updateProjectConfig({
      multiFactorConfig: STAFF_PHONE_MFA_ENABLED
        ? { state: 'ENABLED', factorIds: ['phone'] }
        : { state: 'DISABLED', factorIds: [] },
    });
  }
}
if (uid) {
  await bootstrapExistingAdmin(email, uid);
  console.log('The verified account can sign in at ' + url.href + '.');
} else {
  url.hash = 'invite=' + (await issueInvite(null, { email, role: 'super_admin', sites: [] }));
  console.log('Deliver this one-time invitation privately to the designated administrator. It expires in seven days.');
  console.log(url.href);
}
