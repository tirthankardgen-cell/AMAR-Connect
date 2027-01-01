'use client';
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { ShieldCheck, Stethoscope, Tablet } from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  getMultiFactorResolver,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  type User,
  type MultiFactorError,
} from 'firebase/auth';
import { beginLogin, beginRedirect, completeRedirect, loginAuth, signInWithGoogle } from '@/lib/staff-auth';
import { errorCode, googleErrorMessage, shouldUseRedirect } from '@/lib/login-errors';
import {
  portalNames,
  privateDestination,
  signInPortal,
  STAFF_PHONE_MFA_ENABLED,
  staffTitles,
  type StaffTitle,
  type Role,
  type Staff,
} from '@/lib/staff';
import { rememberStaff, staffRequest } from '@/lib/staff-client';
import type { PhoneFactor } from './phone-verification';
// Preserved for a future update when STAFF_PHONE_MFA_ENABLED is re-enabled.
const PhoneVerification = dynamic(() => import('./phone-verification'), {
  ssr: false,
  loading: () => <p role="status" className="public-form surface login-card">Loading verification…</p>,
});
const watchHash = (fn: () => void) => {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
};
export function StaffLogin({ tenantId }: { tenantId: string | null }) {
  const query = useSearchParams(),
    invite = useSyncExternalStore(
      watchHash,
      () => new URLSearchParams(location.hash.slice(1)).get('invite') || ' ',
      () => ' ',
    ).trim();
  const [step, setStep] = useState<
    'credentials' | 'request' | 'email' | 'profile' | 'recovery' | 'invitation'
  >('credentials');
  const requested = query.get('role');
  const destination = privateDestination(query.get('next'));
  const portal = signInPortal(requested, destination);
  const [register, setRegister] = useState(false);
  const [titleChoice, setTitleChoice] = useState<StaffTitle>('doctor');
  const [existing, setExisting] = useState(false),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState('');
  const creating = invite ? !existing : register && portal !== 'super_admin';
  const [profile, setProfile] = useState({ name: '', specialty: '', registration: '', council: '' }),
    [role, setRole] = useState<Role>('doctor');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState('');
  const [invitationLink, setInvitationLink] = useState('');
  const user = useRef<User | null>(null);
  const [factor, setFactor] = useState<PhoneFactor | null>(null);
  function choosePortal(value: 'doctor' | 'operator' | 'admin') {
    const url = new URL(location.href);
    url.searchParams.set('role', value);
    setRegister(false);
    if (
      (value !== 'admin' && destination.startsWith('/dashboard/admin')) ||
      (value !== 'operator' && destination.startsWith('/dashboard/operations')) ||
      (value === 'operator' && destination.startsWith('/dashboard/patients'))
    )
      url.searchParams.delete('next');
    window.history.replaceState(null, '', url);
    setPassword('');
    setError('');
    setNote('');
  }
  async function enter(u: User) {
    user.current = u;
    if (!u.emailVerified) {
      setStep('email');
      return;
    }
    try {
      const { staff } = await staffRequest<{ staff: Staff }>('/api/staff/session', {
        idToken: await u.getIdToken(true),
        invite,
        ...(step === 'request'
          ? { action: 'request', title: titleChoice }
          : !invite && { loginRole: portal }),
        ...profile,
      });
      await rememberStaff(staff.uid);
      setPassword('');
      location.replace(
        staff.status === 'pending' || step === 'request' ? '/dashboard' : destination,
      );
    } catch (e) {
      if (!invite && errorCode(e) === 'request_access') {
        setTitleChoice(portal === 'device_operator' ? 'device_operator' : 'doctor');
        setProfile({ ...profile, name: u.displayName?.trim().slice(0, 80) || '' });
        setEmail(u.email || '');
        setPassword('');
        setStep('request');
        return;
      }
      if (STAFF_PHONE_MFA_ENABLED && errorCode(e) === 'mfa_required') {
        setFactor({ kind: 'enroll', user: u });
        return;
      }
      if (invite && errorCode(e) === 'invalid' && !profile.name) {
        const check = await staffRequest<{ role: Role }>('/api/staff/session', {
          action: 'invitation',
          email: u.email,
          invite,
        });
        setRole(check.role);
        setStep('profile');
        return;
      }
      throw e;
    }
  }
  const enterRef = useRef(enter);
  useEffect(() => {
    enterRef.current = enter;
  });
  useEffect(() => {
    // completeRedirect shares one cached promise, so StrictMode effect replay
    // awaits the same pending credential instead of consuming it twice.
    const redirect = completeRedirect(tenantId);
    if (!redirect) {
      // Prepare the SDK before the click without clearing a remembered sign-in.
      void loginAuth(tenantId).catch(() => {});
      return;
    }
    let active = true;
    (async () => {
      try {
        const result = await redirect;
        if (!active || !result?.user) return;
        setBusy(true);
        setError('');
        await enterRef.current(result.user);
      } catch (e) {
        if (!active) return;
        const failure = errorCode(e);
        setError(failure.startsWith('auth/')
          ? googleErrorMessage(failure)
          : e instanceof Error ? e.message : 'Sign-in failed. Please try again.');
      } finally {
        if (active) setBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [tenantId]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const google = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'google';
    setBusy(true);
    setError('');
    setNote('');
    try {
      if (step === 'recovery') {
        await sendPasswordResetEmail(await beginLogin(tenantId), email);
        setNote('Password reset instructions sent if this email is registered.');
        setStep('credentials');
      } else if (step === 'credentials') {
        if (invite && !google && !existing) {
          const check = await staffRequest<{ role: Role }>('/api/staff/session', {
            action: 'invitation',
            email,
            invite,
          });
          setRole(check.role);
        }
        try {
          let credential;
          if (google) {
            const provider = new GoogleAuthProvider();
            provider.setCustomParameters({ prompt: 'select_account' });
            try {
              setNote('Choose your Google account in the sign-in window.');
              credential = await signInWithGoogle(tenantId, provider);
              setNote('');
            } catch (e) {
              if (!shouldUseRedirect(e)) throw e;
              setNote('Redirecting to Google sign-in…');
              await beginRedirect(await beginLogin(tenantId), provider);
              return;
            }
          } else {
            const auth = await beginLogin(tenantId);
            credential = creating
              ? await createUserWithEmailAndPassword(auth, email, password)
              : await signInWithEmailAndPassword(auth, email, password);
          }
          if (!credential.user.emailVerified && creating && !google) {
            await sendEmailVerification(credential.user);
            setNote('Verification link sent to your email.');
          }
          await enter(credential.user);
        } catch (e) {
          if (errorCode(e) !== 'auth/multi-factor-auth-required') throw e;
          if (!STAFF_PHONE_MFA_ENABLED)
            throw Error('Two-step verification is still active on this identity provider. Contact your administrator.');
          setFactor({ kind: 'challenge', resolver: getMultiFactorResolver(await loginAuth(tenantId), e as MultiFactorError) });
        }
      } else if (step === 'email') {
        if (!user.current) throw Error('Sign in again.');
        await user.current.reload();
        if (!user.current.emailVerified)
          throw Error('Email not verified yet. Open the link in your inbox.');
        await enter(user.current);
      } else if (step === 'profile' || step === 'request') {
        if (!user.current) throw Error('Sign in again.');
        await enter(user.current);
      }
    } catch (e) {
      if (google) setNote('');
      const failure = errorCode(e);
      if (failure.startsWith('auth/')) {
        setError(googleErrorMessage(failure, invite
          ? 'Email already registered. Choose “Use existing sign-in”.'
          : 'Email already registered. Sign in instead.'));
      } else setError(e instanceof Error ? e.message : 'Sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  if (STAFF_PHONE_MFA_ENABLED && factor) {
    return (
      <PhoneVerification
        factor={factor}
        tenantId={tenantId}
        onVerified={async (verified) => {
          await enter(verified);
          setFactor(null);
        }}
        onReturn={(message) => {
          user.current = null;
          setFactor(null);
          setStep('credentials');
          setExisting(true);
          setError('');
          setPassword('');
          setNote(message || '');
        }}
      />
    );
  }
  const title =
    step === 'request'
      ? 'Request access'
      : step === 'invitation'
        ? 'Use invitation'
        : step === 'recovery'
          ? 'Reset password'
          : step === 'profile'
            ? role === 'doctor'
              ? 'Professional details'
              : 'Complete profile'
            : step === 'email'
              ? 'Verify your email'
              : invite
                ? existing
                  ? 'Accept invitation'
                  : 'Create invited account'
                : creating
                  ? 'Create account'
                  : portalNames[portal];
  const subtitle =
    step === 'request'
      ? email
      : step === 'email'
        ? 'Open the verification link sent to your inbox, then continue.'
        : '';
  return (
    <section
      className={'public-form surface login-card' + (step === 'credentials' && !invite ? ' login-credentials' : '')}
      aria-labelledby="login-heading"
    >
      {step === 'credentials' && !invite && (
        <div className="login-roles" role="group" aria-label="Login type">
          <button type="button" disabled={busy} aria-pressed={portal === 'doctor'} onClick={() => choosePortal('doctor')}>
            <Stethoscope size={16} aria-hidden="true" /> Clinical
          </button>
          <button type="button" disabled={busy} aria-pressed={portal === 'device_operator'} onClick={() => choosePortal('operator')}>
            <Tablet size={16} aria-hidden="true" /> Centre
          </button>
          <button type="button" disabled={busy} aria-pressed={portal === 'super_admin'} onClick={() => choosePortal('admin')}>
            <ShieldCheck size={16} aria-hidden="true" /> Admin
          </button>
        </div>
      )}
      <h1 id="login-heading">{title}</h1>
      {subtitle && <p className="login-subtitle muted">{subtitle}</p>}
      {note && (
        <p role="status" className="save-status login-status">
          {note}
        </p>
      )}
      {error && (
        <p role="alert" className="notice login-notice">
          {error}
        </p>
      )}
      {step !== 'invitation' && (
        <form onSubmit={submit}>
          <fieldset disabled={busy} className="staff-fields">
            {step === 'request' && (
              <>
                <ProfileFields value={profile} doctor={false} change={setProfile} />
                <label className="field">
                  Role
                  <select value={titleChoice} onChange={(e) => setTitleChoice(e.target.value as StaffTitle)}>
                    {(['doctor', 'clinical_expert', 'device_operator'] as const).map((key) => (
                      <option key={key} value={key}>
                        {staffTitles[key]}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {(step === 'credentials' || step === 'recovery') && (
              <label className="field">
                Work email
                <input
                  autoComplete="username"
                  type="email"
                  required
                  placeholder="name@organization.org"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            )}
            {step === 'credentials' && (
              <div className="field">
                <div className="field-header">
                  <label htmlFor="login-password">Password</label>
                  {!creating && (
                    <button
                      type="button"
                      disabled={busy}
                      className="text-button field-action"
                      onClick={() => {
                        setStep('recovery');
                        setError('');
                        setNote('');
                      }}
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  id="login-password"
                  type="password"
                  autoComplete={creating ? 'new-password' : 'current-password'}
                  required
                  minLength={creating ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            )}
            {step === 'profile' && (
              <ProfileFields value={profile} doctor={role === 'doctor'} change={setProfile} />
            )}
            <button className="button primary">
              {busy
                ? 'Please wait…'
                : step === 'request'
                  ? 'Request access'
                  : step === 'recovery'
                    ? 'Send reset link'
                    : step === 'profile'
                      ? 'Continue'
                      : step === 'email'
                        ? 'Continue'
                        : creating
                          ? 'Create account'
                          : 'Sign in'}
            </button>
            {step === 'credentials' && (
              <>
                <div className="login-divider" aria-hidden="true">
                  <span>or</span>
                </div>
                <button type="submit" value="google" formNoValidate className="button google-sign-in">
                  <Image src="/google-g.png" alt="" width={18} height={18} loading="lazy" />
                  Continue with Google
                </button>
              </>
            )}
          </fieldset>
        </form>
      )}
      {step === 'invitation' && (
        <form
          className="invitation-form"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              const url = new URL(invitationLink.trim()),
                token = new URLSearchParams(url.hash.slice(1)).get('invite');
              if (
                url.origin !== location.origin ||
                url.pathname !== '/login' ||
                !token ||
                !/^[A-Za-z0-9_-]{43}$/.test(token)
              )
                throw Error();
              setError('');
              setStep('credentials');
              setInvitationLink('');
              setExisting(false);
              location.hash = 'invite=' + token;
            } catch {
              setError('Enter a valid invitation link for this site.');
            }
          }}
        >
          <label className="field">
            Invitation link
            <input
              type="url"
              required
              autoComplete="off"
              placeholder="https://..."
              value={invitationLink}
              onChange={(e) => setInvitationLink(e.target.value)}
            />
          </label>
          <button className="button primary">Continue</button>
        </form>
      )}
      {step === 'credentials' && (
        <div className="login-links">
          {invite ? (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setExisting(!existing);
                setError('');
              }}
            >
              {existing ? 'Create account' : 'Use existing sign-in'}
            </button>
          ) : (
            <>
              {portal !== 'super_admin' && (
                <button
                  type="button"
                  className="text-button"
                  disabled={busy}
                  onClick={() => {
                    setRegister(!register);
                    setError('');
                    setNote('');
                    setPassword('');
                  }}
                >
                  {creating ? 'Back to sign-in' : 'Create account'}
                </button>
              )}
              {!creating && (
                <button
                  type="button"
                  className="text-button muted-link"
                  disabled={busy}
                  onClick={() => {
                    setError('');
                    setNote('');
                    setStep('invitation');
                  }}
                >
                  Use invitation
                </button>
              )}
            </>
          )}
        </div>
      )}
      {step === 'request' && (
        <div className="login-links">
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={() => {
              location.replace('/login');
            }}
          >
            Use another account
          </button>
        </div>
      )}
      {step === 'email' && (
        <div className="login-links">
          <button
            type="button"
            className="text-button"
            disabled={busy}
            onClick={async () => {
              try {
                if (user.current) await sendEmailVerification(user.current);
                setNote('Verification email sent.');
              } catch {
                setError('Could not resend email. Try again shortly.');
              }
            }}
          >
            Resend email
          </button>
          <button
            type="button"
            className="text-button muted-link"
            disabled={busy}
            onClick={() => {
              setError('');
              setNote('');
              setStep('credentials');
            }}
          >
            Back to sign-in
          </button>
        </div>
      )}
      {(step === 'recovery' || step === 'invitation') && (
        <div className="login-links">
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setError('');
              setNote('');
              setStep('credentials');
            }}
          >
            Back to sign-in
          </button>
        </div>
      )}
    </section>
  );
}
export function ProfileFields({
  value,
  doctor,
  change,
}: {
  value: { name: string; specialty: string; registration: string; council: string };
  doctor: boolean;
  change: (v: typeof value) => void;
}) {
  const fields = [
    ['name', 'Full name'],
    ...(doctor
      ? [
          ['specialty', 'Specialty'],
          ['registration', 'Medical registration number'],
          ['council', 'Registration authority or medical council'],
        ]
      : []),
  ] as [keyof typeof value, string][];
  return (
    <>
      {fields.map(([id, label]) => (
        <label className="field" key={id}>
          {label}
          <input
            required
            maxLength={['name', 'registration'].includes(id) ? 80 : 120}
            value={value[id]}
            onChange={(e) => change({ ...value, [id]: e.target.value })}
          />
        </label>
      ))}
    </>
  );
}
