import { getApps, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  getRedirectResult,
  initializeAuth,
  browserPopupRedirectResolver,
  browserLocalPersistence,
  inMemoryPersistence,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type AuthProvider,
  type UserCredential,
} from 'firebase/auth';
import { firebaseConfig } from './firebase';
import { installTabOpener, openGoogleTab } from './popup-opener';
import { googleRedirectPending, REDIRECT_PENDING_KEY } from './login-errors';

const POPUP_FALLBACK_TIMEOUT_MS = 120000;
let prepared: ReturnType<typeof initialize> | undefined;
async function initialize(tenantId?: string | null) {
  const app =
    getApps().find((a) => a.name === 'immortals-staff-login') ||
    initializeApp(firebaseConfig, 'immortals-staff-login');
  // Keep the redirect user temporary until the staff endpoint accepts it.
  // Ordinary page loads must leave an existing account's persistence intact.
  const auth = googleRedirectPending()
    ? initializeAuth(app, { persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver })
    : getAuth(app);
  const host = process.env.NEXT_PUBLIC_AUTH_EMULATOR_HOST;
  if (host && app.options.projectId?.startsWith('demo-'))
    connectAuthEmulator(auth, 'http://' + host, { disableWarnings: true });
  if (tenantId !== undefined) auth.tenantId = tenantId;
  await auth.authStateReady();
  if (tenantId === undefined) auth.tenantId = auth.currentUser?.tenantId ?? null;
  return auth;
}
export const loginAuth = (tenantId?: string | null) => (prepared ??= initialize(tenantId));

// Keep incomplete enrollment and failed sign-ins out of persistent browser storage.
export async function beginLogin(tenantId: string | null) {
  const auth = await loginAuth(tenantId);
  auth.tenantId = tenantId;
  await setPersistence(auth, inMemoryPersistence);
  return auth;
}
export async function signInWithGoogle(tenantId: string | null, provider: AuthProvider) {
  const opening = openGoogleTab(window);
  if (!opening) return signInWithPopup(await beginLogin(tenantId), provider);
  const tab = await opening;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let restore: (() => void) | undefined;
  try {
    const auth = await beginLogin(tenantId);
    const emulator = auth.emulatorConfig;
    const handler = emulator
      ? `${emulator.protocol}://${emulator.host}:${emulator.port}/emulator/auth/handler`
      : `https://${auth.config.authDomain}/__/auth/handler`;
    restore = installTabOpener(window, tab, handler);
    return await Promise.race([
      signInWithPopup(auth, provider),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            Object.assign(new Error('Google sign-in timed out.'), { code: 'auth/timeout' }),
          );
        }, POPUP_FALLBACK_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    restore?.();
    tab.close();
  }
}

// Some embedded browsers and webviews do not provide window.open or block
// popups. A full-page redirect uses Firebase's session-scoped redirect state;
// the signed-in user is kept in memory until the staff session is verified.
export async function beginRedirect(auth: Auth, provider: AuthProvider) {
  await setPersistence(auth, inMemoryPersistence);
  try {
    sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
  } catch {
    throw Object.assign(new Error('Sign-in requires browser storage.'), { code: 'auth/web-storage-unsupported' });
  }
  try {
    await signInWithRedirect(auth, provider);
  } catch (e) {
    try {
      sessionStorage.removeItem(REDIRECT_PENDING_KEY);
    } catch {
      // Ignore cleanup failures.
    }
    throw e;
  }
}

async function readRedirect(tenantId: string | null) {
  try {
    const auth = await loginAuth(tenantId);
    const result = await getRedirectResult(auth);
    if (!result?.user) throw Object.assign(new Error('Missing redirect result.'), { code: 'auth/redirect-failed' });
    return result;
  } finally {
    try { sessionStorage.removeItem(REDIRECT_PENDING_KEY); } catch { /* Storage was disabled during sign-in. */ }
  }
}

const redirectResults = new Map<string, Promise<UserCredential>>();
export function completeRedirect(tenantId: string | null) {
  // React StrictMode may rerun the login effect; share one result read so a
  // pending credential cannot be consumed by a discarded effect run.
  if (!googleRedirectPending()) return null;
  const key = tenantId ?? '';
  let result = redirectResults.get(key);
  if (!result) {
    result = readRedirect(tenantId);
    redirectResults.set(key, result);
    const release = () => redirectResults.delete(key);
    void result.then(release, release);
  }
  return result;
}
export async function rememberLogin() {
  await setPersistence(await loginAuth(), browserLocalPersistence);
}
export async function forgetLogin() {
  await signOut(await loginAuth());
}
