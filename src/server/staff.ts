import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { FieldValue, type Transaction, type WriteBatch } from 'firebase-admin/firestore';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { db, staffAuth } from './firebase.ts';
import { invalidateAccessCache } from './redis.ts';
import {
  doctorProfile,
  needsPhone,
  requestRole,
  emailAddress,
  field,
  key,
  keys,
  portalNames,
  reject,
  roles,
  type Role,
  type Staff,
} from '../lib/staff.ts';

export const SESSION_COOKIE = 'immortals_session';
export const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const invites = () => db().collection('staff_invitations');
const people = () => db().collection('staff');
export function audit(
  tx: Transaction | WriteBatch,
  actor: string,
  action: string,
  subject: string,
  outcome = 'allowed',
) {
  tx.create(db().collection('staff_audit').doc(), {
    actor,
    action,
    subject,
    outcome,
    at: FieldValue.serverTimestamp(),
  });
}
export async function logAccess(actor: string, action: string, subject: string, outcome = 'allowed') {
  await db()
    .collection('staff_audit')
    .add({ actor, action, subject, outcome, at: FieldValue.serverTimestamp() });
}
function publicStaff(uid: string, raw: FirebaseFirestore.DocumentData): Staff {
  return {
    uid,
    role: raw.role,
    expert: raw.role === 'doctor' && raw.expert === true,
    byRequest: raw.byRequest === true,
    email: raw.email,
    status: raw.status,
    name: raw.name,
    specialty: raw.specialty || '',
    registration: raw.registration || '',
    council: raw.council || '',
    sites: raw.sites || [],
    revision: raw.revision || 0,
  };
}
function transientAuthError(error: unknown) {
  return error instanceof Error && 'code' in error &&
    ['app/network-error', 'app/network-timeout', 'auth/internal-error', 'auth/too-many-requests'].includes(String(error.code));
}
const denied = () =>
  reject(403, 'denied', 'This account does not have access to the requested workspace.');
export async function requireSession(cookie?: string, role?: Role | readonly Role[]) {
  if (!cookie) reject(401, 'signin', 'Sign in to continue.');
  let identity: DecodedIdToken;
  try {
    identity = await staffAuth().verifySessionCookie(cookie, true);
  } catch (error) {
    if (transientAuthError(error)) throw error;
    return reject(401, 'signin', 'Your session has ended. Sign in again.');
  }
  const [saved, issued] = await db().getAll(
    people().doc(identity.uid),
    db().collection('staff_sessions').doc(hash(cookie)),
  );
  if (
    !issued.exists ||
    issued.get('uid') !== identity.uid ||
    issued.get('expiresAt').toMillis() <= Date.now() ||
    (saved.get('sessionsInvalidBefore') ?? 0) >= issued.get('issuedAt')
  )
    return denied();
  const raw = saved.data();
  if (
    !raw ||
    raw.status === 'disabled' ||
    !roles.includes(raw.role) ||
    (identity.firebase?.tenant || '') !== (process.env.STAFF_AUTH_TENANT_ID || '') ||
    !identity.email_verified ||
    raw.email !== identity.email?.toLowerCase()
  )
    return denied();
  const staff = publicStaff(identity.uid, raw);
  if (needsPhone(staff.role, staff.byRequest) && !identity.firebase?.sign_in_second_factor) return denied();
  const expected = role === undefined ? [] : Array.isArray(role) ? role : [role];
  if (expected.length && (staff.status !== 'active' || !expected.includes(staff.role))) return denied();
  return staff;
}
function inviteRef(email: string) {
  return invites().doc(hash(email));
}
// Trusted bootstrap command only. Every subsequent web session still requires the owner's MFA.
export async function bootstrapExistingAdmin(address: string, uid: string) {
  const email = emailAddress(address);
  const account = await staffAuth().getUser(key(uid));
  if (account.disabled || !account.emailVerified || account.email?.toLowerCase() !== email) {
    reject(409, 'bootstrap', 'The supplied UID must belong to the active, verified work email.');
  }
  const emailHash = hash(email);
  const lock = db().doc('staff_setup/first_admin');
  const member = people().doc(account.uid);
  const emailIndex = db().collection('staff_emails').doc(emailHash);
  const invitation = inviteRef(email);
  await db().runTransaction(async (tx) => {
    const [first, current, indexed, openInvite] = await tx.getAll(lock, member, emailIndex, invitation);
    if (
      (first.exists && first.get('emailHash') !== emailHash) ||
      (first.get('uid') && first.get('uid') !== account.uid) ||
      (indexed.exists && indexed.get('uid') !== account.uid) ||
      (current.exists && (current.get('email') !== email ||
        current.get('role') !== 'super_admin' || current.get('status') !== 'active'))
    ) {
      reject(409, 'bootstrap', 'A conflicting staff identity or membership already exists.');
    }
    const pending = openInvite.get('state') === 'issued';
    if (first.get('uid') === account.uid && current.exists && indexed.exists && !pending) return;
    tx.set(lock, {
      emailHash, uid: account.uid,
      ...(!first.exists ? { createdAt: FieldValue.serverTimestamp() } : {}),
    }, { merge: true });
    if (!current.exists) {
      const staff: Staff = {
        uid: account.uid, email, name: account.displayName?.trim() || email,
        role: 'super_admin', status: 'active', sites: [],
        specialty: '', council: '', registration: '', revision: 1,
      };
      tx.create(member, { ...staff, createdAt: FieldValue.serverTimestamp() });
    }
    if (!indexed.exists) tx.create(emailIndex, { uid: account.uid });
    if (pending) {
      tx.update(invitation, {
        state: 'accepted', digest: FieldValue.delete(), acceptedAt: FieldValue.serverTimestamp(),
      });
    }
    audit(tx, 'bootstrap', 'staff.bootstrap_existing', account.uid);
  });
}
function matches(raw: FirebaseFirestore.DocumentData | undefined, token: unknown) {
  if (
    !raw ||
    raw.state !== 'issued' ||
    raw.expires <= Date.now() ||
    typeof token !== 'string' ||
    token.length !== 43 ||
    typeof raw.digest !== 'string' ||
    raw.digest.length !== 64
  )
    return false;
  return timingSafeEqual(Buffer.from(hash(token)), Buffer.from(raw.digest));
}
export async function issueInvite(actor: string | null, input: Record<string, unknown>) {
  const email = emailAddress(input.email),
    role = input.role as Role,
    sites = keys(input.sites || [], 20);
  if (
    !roles.includes(role) ||
    (role !== 'super_admin' && !sites.length) ||
    (!actor && role !== 'super_admin')
  )
    reject(400, 'invalid', 'Choose a role and its assigned sites.');
  const token = randomBytes(32).toString('base64url');
  await db().runTransaction(async (tx) => {
    const bootstrap = db().doc('staff_setup/first_admin');
    const first = !actor ? (await tx.get(bootstrap)).data() : undefined;
    if (first && first.emailHash !== hash(email))
      reject(409, 'exists', 'The first super admin invitation belongs to the designated account.');
    const emailRef = db().collection('staff_emails').doc(hash(email));
    if ((await tx.get(emailRef)).exists)
      reject(409, 'exists', 'A staff profile already exists for that work email.');
    for (const site of sites)
      if (!(await tx.get(db().collection('sites').doc(site))).exists)
        reject(400, 'invalid', 'Select a registered site.');
    tx.set(inviteRef(email), {
      email,
      role,
      expert: role === 'doctor' && input.expert === true,
      sites,
      state: 'issued',
      digest: hash(token),
      expires: Date.now() + 7 * 86400000,
      createdBy: actor || 'bootstrap',
      createdAt: FieldValue.serverTimestamp(),
    });
    if (!actor && !first)
      tx.create(bootstrap, { emailHash: hash(email), createdAt: FieldValue.serverTimestamp() });
    audit(tx, actor || 'bootstrap', 'staff.invite', hash(email));
  });
  return token;
}
export async function invitation(email: unknown, token: unknown) {
  const raw = (await inviteRef(emailAddress(email)).get()).data();
  if (!matches(raw, token))
    reject(
      403,
      'invitation',
      'This invitation is invalid or expired. Contact the inviting administrator.',
    );
  return { role: raw!.role as Role };
}
export async function startSession(input: Record<string, unknown>) {
  if (typeof input.idToken !== 'string' || input.idToken.length > 16000) return denied();
  let id: DecodedIdToken;
  try {
    id = await staffAuth().verifyIdToken(input.idToken, true);
  } catch (error) {
    if (transientAuthError(error)) throw error;
    return reject(401, 'signin', 'Sign in again to continue.');
  }
  if ((id.firebase?.tenant || '') !== (process.env.STAFF_AUTH_TENANT_ID || '')) return denied();
  if (!id.email || !id.email_verified)
    reject(403, 'verify_email', 'Verify your work email before signing in.');
  const resume = input.action === 'resume';
  // Interactive changes need a recent sign-in. Renewal needs a freshly issued Firebase token.
  const proofTime = resume ? id.iat : id.auth_time;
  if (!Number.isFinite(proofTime) || Date.now() / 1000 - proofTime > 300)
    reject(401, 'signin', 'Sign in again to continue.');
  const email = emailAddress(id.email);
  const staff = await db().runTransaction(async (tx) => {
    const ref = people().doc(id.uid),
      current = (await tx.get(ref)).data();
    if (resume && (!current || (current.sessionsInvalidBefore ?? 0) >= id.auth_time * 1000))
      return denied();
    if (current && (current.email !== email || current.status === 'disabled')) return denied();
    const invited = current ? undefined : (await tx.get(inviteRef(email))).data();
    // A request is bound to the verified Firebase identity and starts without site or patient access.
    if (!current && !input.invite && input.loginRole !== 'super_admin') {
      if (invited?.state === 'issued' && invited.expires > Date.now())
        reject(409, 'invitation', 'You already have an invitation. Open the link your administrator shared.');
      if (input.action !== 'request')
        reject(403, 'request_access', 'Request access from an administrator.');
      const { role, expert } = requestRole(input.title);
      const emailRef = db().collection('staff_emails').doc(hash(email));
      if ((await tx.get(emailRef)).exists) return denied();
      const applicant: Staff = {
        ...doctorProfile(input, role, true), uid: id.uid, email, role, expert, byRequest: true,
        status: 'pending', sites: [], revision: 1,
      };
      tx.create(ref, { ...applicant, createdAt: FieldValue.serverTimestamp() });
      tx.create(emailRef, { uid: id.uid });
      audit(tx, id.uid, 'staff.request', id.uid);
      return applicant;
    }
    if (!current && !matches(invited, input.invite)) return denied();
    const role = (current || invited)!.role as Role;
    if (input.loginRole !== undefined && input.loginRole !== role)
      reject(403, 'login_role', 'Choose ' + portalNames[role] + ' to sign in with this account.');
    if (needsPhone(role, current?.byRequest === true) && !id.firebase?.sign_in_second_factor)
      reject(403, 'mfa_required', 'Verify your second factor to continue.');
    if (current) return publicStaff(id.uid, current);
    const emailRef = db().collection('staff_emails').doc(hash(email));
    if ((await tx.get(emailRef)).exists) return denied();
    const profile = doctorProfile(input, role);
    const member: Staff = {
      uid: id.uid,
      email,
      ...profile,
      role,
      expert: role === 'doctor' && invited!.expert === true,
      status: role === 'doctor' ? 'pending' : 'active',
      sites: invited!.sites,
      revision: 1,
    };
    tx.create(ref, { ...member, createdAt: FieldValue.serverTimestamp() });
    tx.create(emailRef, { uid: id.uid });
    tx.update(inviteRef(email), {
      state: 'accepted',
      digest: FieldValue.delete(),
      acceptedAt: FieldValue.serverTimestamp(),
    });
    audit(tx, id.uid, 'staff.accept', id.uid);
    return member;
  });
  const cookie = await staffAuth().createSessionCookie(input.idToken, { expiresIn: SESSION_MS });
  const issuedAt = Date.now();
  const issued = db().batch();
  issued.set(db().collection('staff_sessions').doc(hash(cookie)), {
    uid: staff.uid, issuedAt, expiresAt: new Date(issuedAt + SESSION_MS),
  });
  audit(issued, staff.uid, resume ? 'staff.resume' : 'staff.sign_in', staff.uid);
  await issued.commit();
  return { staff, cookie };
}
export async function endSession(cookie?: string) {
  if (!cookie) return;
  const ref = db().collection('staff_sessions').doc(hash(cookie));
  await db().runTransaction(async (tx) => {
    const saved = await tx.get(ref);
    if (saved.exists) {
      tx.delete(ref);
      audit(tx, saved.get('uid'), 'staff.sign_out', saved.get('uid'));
    }
  });
}
export async function changeStaff(actor: Staff, input: Record<string, unknown>, own = false) {
  const uid = own ? actor.uid : key(input.uid);
  await db().runTransaction(async (tx) => {
    const ref = people().doc(uid),
      saved = (await tx.get(ref)).data();
    if (!saved || saved.revision !== input.revision)
      reject(409, 'conflict', 'The profile changed. Reload it and review the current values.');
    let patch: Record<string, unknown>, action: string;
    if (own) {
      const profile = doctorProfile(input, saved.role, saved.byRequest === true);
      const changed = Object.entries(profile).some(([k, v]) => v !== saved[k]);
      if (!changed) return;
      patch = {
        ...profile,
        ...(saved.role === 'doctor' ? { status: 'pending', verifiedBy: null, verification: null } : {}),
      };
      action = 'staff.profile';
    } else if (input.action === 'reviewRequest') {
      if (actor.role !== 'super_admin' || actor.status !== 'active' || actor.uid === uid ||
          !saved.byRequest || saved.status !== 'pending' || saved.role === 'super_admin') return denied();
      if (input.decision !== 'approve' && input.decision !== 'decline')
        reject(400, 'invalid', 'Choose a review decision.');
      const approve = input.decision === 'approve';
      const sites: string[] = [];
      if (approve) {
        if (input.site) {
          const site = key(input.site);
          if (!(await tx.get(db().collection('sites').doc(site))).exists)
            reject(400, 'invalid', 'Choose an existing clinic or camp.');
          sites.push(site);
        } else {
          const name = field(input.siteName, 'clinic or camp name');
          const ref = db().collection('sites').doc();
          tx.create(ref, { name, updatedAt: FieldValue.serverTimestamp() });
          sites.push(ref.id);
          audit(tx, actor.uid, 'site.save', ref.id);
        }
      }
      patch = {
        sites, status: approve ? 'active' : 'disabled', reviewedBy: actor.uid,
        reviewedAt: FieldValue.serverTimestamp(), ...(!approve && { sessionsInvalidBefore: Date.now() }),
      };
      action = approve ? 'staff.approve' : 'staff.decline';
    } else {
      if (uid === actor.uid)
        reject(
          400,
          'self',
          'Use your own profile to edit your details. Another admin must change your membership.',
        );
      const role = input.role as Role,
        sites = keys(input.sites, 20),
        status = input.status;
      if (
        !roles.includes(role) ||
        !['active', 'pending', 'disabled'].includes(String(status)) ||
        (role !== 'super_admin' && !sites.length)
      )
        reject(400, 'invalid', 'Choose a valid role, status and site scope.');
      for (const site of sites)
        if (!(await tx.get(db().collection('sites').doc(site))).exists)
          reject(400, 'invalid', 'Select a registered site.');
      const verify = role === 'doctor' && status === 'active';
      const byRequest = saved.byRequest === true && saved.role === role;
      if (verify) doctorProfile(saved, role, byRequest);
      const reference = verify && !byRequest
        ? field(input.verification, 'clinician verification reference', 160)
        : null;
      patch = {
        role,
        sites,
        status,
        expert: role === 'doctor' && input.expert === true,
        byRequest,
        verification: reference,
        verifiedBy: verify && !byRequest ? actor.uid : null,
        ...(status === 'disabled' ? { sessionsInvalidBefore: Date.now() } : {}),
      };
      action = 'staff.membership';
    }
    tx.update(ref, { ...patch, revision: saved.revision + 1, updatedAt: FieldValue.serverTimestamp() });
    audit(tx, actor.uid, action, uid);
  });
  await invalidateAccessCache();
}
export async function listStaff() {
  const [members, pending] = await Promise.all([
    people().orderBy('email').get(),
    invites().where('state', '==', 'issued').get(),
  ]);
  return {
    members: members.docs.map((d) => publicStaff(d.id, d.data())),
    invitations: pending.docs.map((d) => ({
      email: d.get('email'),
      role: d.get('role') as Role,
      expert: d.get('expert') === true,
      expires: d.get('expires'),
      sites: d.get('sites'),
    })),
  };
}
export async function revokeInvitation(actor: Staff, email: unknown) {
  const ref = inviteRef(emailAddress(email));
  await db().runTransaction(async (tx) => {
    if ((await tx.get(ref)).get('state') !== 'issued')
      reject(409, 'conflict', 'This invitation is no longer open.');
    tx.update(ref, { state: 'revoked', digest: FieldValue.delete() });
    audit(tx, actor.uid, 'staff.revoke_invite', ref.id);
  });
}
