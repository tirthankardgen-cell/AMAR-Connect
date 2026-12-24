'use client';
import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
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
  signInWithPopup,
  type User,
  type MultiFactorError,
} from 'firebase/auth';
import { beginLogin } from '@/lib/staff-auth';
import { portalNames, privateDestination, signInPortal, staffTitles, type StaffTitle, type Role, type Staff } from '@/lib/staff';
import { rememberStaff, staffRequest } from '@/lib/staff-client';
import type { PhoneFactor } from './phone-verification';
const PhoneVerification = dynamic(() => import('./phone-verification'), {
  ssr: false, loading: () => <p role="status" className="public-form surface">Opening phone verification…</p>,
});
const watchHash = (fn: () => void) => {
  window.addEventListener('hashchange', fn);
  return () => window.removeEventListener('hashchange', fn);
};
function errorCode(e: unknown) {
  return e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
}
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
    if (value !== 'admin' && destination.startsWith('/dashboard/admin') ||
        value !== 'operator' && destination.startsWith('/dashboard/operations') ||
        value === 'operator' && destination.startsWith('/dashboard/patients')) url.searchParams.delete('next');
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
        ...(step === 'request' ? { action: 'request', title: titleChoice } : !invite && { loginRole: portal }),
        ...profile,
      });
      await rememberStaff();
      setPassword('');
      location.replace(
        staff.status === 'pending' || step === 'request' ? '/dashboard' : destination,
      );
    } catch (e) {
      if (!invite && errorCode(e) === 'request_access') {
        setTitleChoice(portal === 'device_operator' ? 'device_operator' : 'doctor');
        setProfile({ ...profile, name: u.displayName?.trim().slice(0,80) || '' });
        setEmail(u.email || '');
        setPassword('');
        setStep('request');
        return;
      }
      if (errorCode(e) === 'mfa_required') {
        setFactor({ kind: 'enroll', user: u });
        return;
      }
      if (invite && errorCode(e) === 'invalid' && !profile.name) {
        const check = await staffRequest<{ role: Role }>('/api/staff/session', {
          action: 'invitation', email: u.email, invite,
        });
        setRole(check.role);
        setStep('profile');
        return;
      }
      throw e;
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const google = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'google';
    setBusy(true);
    setError('');
    setNote('');
    try {
      const auth = await beginLogin(tenantId);
      if (step === 'recovery') {
        await sendPasswordResetEmail(auth, email);
        setNote('If this email has a staff sign-in, check the inbox for recovery instructions.');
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
          const provider = new GoogleAuthProvider();
          provider.setCustomParameters({ prompt: 'select_account' });
          const credential = google
            ? await signInWithPopup(auth, provider)
            : creating
              ? await createUserWithEmailAndPassword(auth, email, password)
              : await signInWithEmailAndPassword(auth, email, password);
          if (!credential.user.emailVerified && creating && !google) {
            await sendEmailVerification(credential.user);
            setNote('Check your inbox for the verification link.');
          }
          await enter(credential.user);
        } catch (e) {
          if (errorCode(e) !== 'auth/multi-factor-auth-required') throw e;
          setFactor({ kind: 'challenge', resolver: getMultiFactorResolver(auth, e as MultiFactorError) });
        }
      } else if (step === 'email') {
        if (!user.current) throw Error('Sign in again.');
        await user.current.reload();
        if (!user.current.emailVerified)
          throw Error('The work email has not been verified yet. Open the link in your inbox.');
        await enter(user.current);
      } else if (step === 'profile' || step === 'request') {
        if (!user.current) throw Error('Sign in again.');
        await enter(user.current);
      }
    } catch (e) {
      const failure = errorCode(e);
      if (failure.startsWith('auth/')) {
        const messages: Record<string, string> = {
          'auth/invalid-credential': 'The email or password could not be verified.',
          'auth/weak-password': 'Use a longer password.',
          'auth/email-already-in-use':
            invite ? 'This email already has a sign-in. Choose “Use my existing sign-in”.' : 'This email already has an account. Return to sign-in.',
          'auth/popup-blocked': 'Allow the Google sign-in window and try again.',
          'auth/popup-closed-by-user': 'The sign-in window was closed. You can try again.',
          'auth/unauthorized-domain': 'This website domain needs to be configured for staff sign-in.',
          'auth/too-many-requests': 'Too many attempts. Try again later.',
          'auth/operation-not-allowed':
            'The sign-in provider is awaiting setup. Contact the administrator.',
        };
        setError(
          messages[failure] || 'Firebase could not complete this sign-in step. Please try again.',
        );
      } else setError(e instanceof Error ? e.message : 'Sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  if (factor) {
    return <PhoneVerification factor={factor} tenantId={tenantId}
      onVerified={async verified => { await enter(verified); setFactor(null); }}
      onReturn={message => {
        user.current = null; setFactor(null); setStep('credentials'); setExisting(true);
        setError(''); setPassword(''); setNote(message || '');
      }} />;
  }
  const title = step === 'request' ? 'Request access' : step === 'invitation' ? 'Open your invitation' : step === 'recovery'
      ? 'Recover your sign-in'
      : step === 'profile'
        ? role === 'doctor' ? 'Professional details' : 'Complete your profile'
        : step === 'email'
          ? 'Verify your work email'
          : invite ? (existing ? 'Continue with your invitation' : 'Accept your staff invitation') : creating ? 'Create an account' : portalNames[portal];
  return (
    <section className={'public-form surface' + (step === 'credentials' && !invite ? ' login-credentials' : '')}
      aria-labelledby="login-heading">
      {step === 'credentials' && !invite && (
        <div className="login-roles" role="group" aria-label="Login type">
          <button type="button" disabled={busy} aria-pressed={portal === 'doctor'} onClick={() => choosePortal('doctor')}>
            <Stethoscope size={18} aria-hidden="true" /> Clinical
          </button>
          <button type="button" disabled={busy} aria-pressed={portal === 'device_operator'} onClick={() => choosePortal('operator')}>
            <Tablet size={18} aria-hidden="true" /> Centre
          </button>
          <button type="button" disabled={busy} aria-pressed={portal === 'super_admin'} onClick={() => choosePortal('admin')}>
            <ShieldCheck size={18} aria-hidden="true" /> Admin
          </button>
        </div>
      )}
      <h1 id="login-heading">{title}</h1>
      <p className="muted" role={step === 'credentials' && note ? 'status' : undefined}>
        {step === 'request' ? email + ' · Your administrator will review this request.' :
          step === 'credentials' && note ? note : creating && !invite ? 'Verify your work email, then request access to your team.' : step === 'invitation' ? 'Paste the invitation from your clinic administrator.' : step === 'profile'
          ? role === 'doctor' ? 'Your administrator will review these details.' : 'Enter your name for the staff directory.'
          : step === 'email'
                ? 'Open the verification link in your inbox, then continue here.'
                : step === 'recovery'
                  ? 'Enter the work email associated with your account.'
                  : step === 'credentials'
                    ? invite ? 'Use the work email on your invitation.'
                      : portal === 'doctor' ? 'Doctors and clinical experts can review patient visits here.'
                      : portal === 'device_operator' ? 'Centre users can register patients and manage devices here.'
                      : 'Administrators can manage teams, sites and patient access here.'
                    : ''}
      </p>
      {step !== 'invitation' && <form onSubmit={submit}>
        <fieldset disabled={busy} className="staff-fields">
          {step === 'request' && <>
            <ProfileFields value={profile} doctor={false} change={setProfile}/>
            <label className="field">Requested role
              <select value={titleChoice} onChange={e => setTitleChoice(e.target.value as StaffTitle)}>
                {(['doctor','clinical_expert','device_operator'] as const).map(key =>
                  <option key={key} value={key}>{staffTitles[key]}</option>)}
              </select>
            </label>
          </>}
          {(step === 'credentials' || step === 'recovery') && (
            <label className="field">
              Work email
              <input
                autoComplete="username"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          )}
          {step === 'credentials' && (
            <label className="field">
              Password
              <input
                type="password"
                autoComplete={creating ? 'new-password' : 'current-password'}
                required
                minLength={creating ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          )}
          {step === 'profile' && (
            <ProfileFields value={profile} doctor={role === 'doctor'} change={setProfile} />
          )}
          <button className="button primary">
            {busy
              ? 'Working…'
              : step === 'request' ? 'Send request'
              : step === 'recovery'
                ? 'Send recovery email'
                : step === 'profile'
                  ? 'Create profile'
                  : step === 'email'
                        ? 'I verified my email'
                        : creating
                          ? 'Create account'
                          : 'Sign in'}
          </button>
          {step === 'credentials' && (
            <button type="submit" value="google" formNoValidate className="button google-sign-in">
              <Image src="/google-g.png" alt="" width={20} height={20} />
              Continue with Google
            </button>
          )}
        </fieldset>
      </form>}
      {step === 'credentials' && (
        <div className="form-actions">
          {invite && (
            <button
              className="text-button"
              onClick={() => {
                setExisting(!existing);
                setError('');
              }}
            >
              {existing ? 'Create account' : 'Use my existing sign-in'}
            </button>
          )}
          {!invite && portal !== 'super_admin' && <button className="text-button" disabled={busy} onClick={() => {
            setRegister(!register); setError(''); setNote(''); setPassword('');
          }}>{creating ? 'Back to sign-in' : 'Create account'}</button>}
          <button disabled={busy}
            className="text-button"
            onClick={() => {
              setStep('recovery');
              setError('');
            }}
          >
            Forgot password?
          </button>
        </div>
      )}
      {step === 'credentials' && !invite && !creating && <p className="login-help">
        {portal !== 'super_admin' && 'New here? Sign in with Google or create an account to request access. '}
        <button className="text-button" disabled={busy} onClick={() => {
          setError(''); setNote(''); setStep('invitation');
        }}>Use an invitation</button>
      </p>}
      {step === 'credentials' && <p className="login-help">You’ll stay signed in on this browser. Sign out before leaving a shared device.</p>}
      {step === 'request' && <button type="button" className="text-button" disabled={busy}
        onClick={() => { location.replace('/login'); }}>Use another account</button>}
      {step === 'invitation' && (
          <form className="invitation-form"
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
                setError('Paste the invitation link issued for this website.');
              }
            }}
          >
            <label className="field">
              Invitation link
              <input
                type="url"
                required
                autoComplete="off"
                value={invitationLink}
                onChange={(e) => setInvitationLink(e.target.value)}
              />
            </label>
            <button className="button">Open invitation</button>
          </form>
      )}
      {step === 'email' && (
        <button
          className="text-button"
          disabled={busy}
          onClick={async () => {
            try {
              if (user.current) await sendEmailVerification(user.current);
              setNote('Verification email sent.');
            } catch {
              setError('Could not resend the email. Try again shortly.');
            }
          }}
        >
          Resend verification email
        </button>
      )}
      {(step === 'recovery' || step === 'invitation') && (
        <button className="text-button" onClick={() => { setError(''); setNote(''); setStep('credentials'); }}>
          Back to sign-in
        </button>
      )}
      {note && step !== 'credentials' && (
        <p role="status" className="save-status">
          {note}
        </p>
      )}
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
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
