import { getApps, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  getRedirectResult,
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
import { installAnchorPopupOpener } from './popup-opener';

const REDIRECT_PENDING_KEY = 'amar.googleRedirectPending';
const POPUP_FALLBACK_TIMEOUT_MS = 120000;
let prepared: ReturnType<typeof initialize> | undefined;
async function initialize(tenantId?: string | null) {
  const app =
    getApps().find((a) => a.name === 'immortals-staff-login') ||
    initializeApp(firebaseConfig, 'immortals-staff-login');
  const auth = getAuth(app);
  const host = process.env.NEXT_PUBLIC_AUTH_EMULATOR_HOST;
  if (host && app.options.projectId?.startsWith('demo-'))
    connectAuthEmulator(auth, 'http://' + host, { disableWarnings: true });
  await auth.authStateReady();
  auth.tenantId = tenantId === undefined ? auth.currentUser?.tenantId ?? null : tenantId;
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
export async function signInWithGoogle(auth: Auth, provider: AuthProvider) {
  // Browsers without window.open can still open the popup through an anchor
  // click. This keeps the popup's opener link intact and avoids Firebase's
  // cross-site redirect helper, whose iframe storage is partitioned.
  const restore = installAnchorPopupOpener(window);
  if (!restore) return signInWithPopup(auth, provider);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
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
    restore();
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
    // Storage may be unavailable in private or restricted contexts.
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

async function readRedirect(auth: Auth) {
  let result: UserCredential | null = null;
  let failure: unknown;
  try {
    result = await getRedirectResult(auth);
  } catch (e) {
    failure = e;
  }
  let pending = false;
  try {
    pending = sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
    sessionStorage.removeItem(REDIRECT_PENDING_KEY);
  } catch {
    // Storage may be unavailable; fall through to the normal result.
  }
  if (failure) throw failure;
  if (result?.user) return result;
  if (pending) {
    throw Object.assign(
      new Error('Google sign-in did not complete in this browser. Allow popups for this site and try again.'),
      { code: 'auth/redirect-failed' },
    );
  }
  return result;
}

const redirectResults = new Map<string, Promise<UserCredential | null>>();
export function completeRedirect(tenantId: string | null) {
  // React StrictMode may rerun the login effect; share one result read so a
  // pending credential cannot be consumed by a discarded effect run.
  const key = tenantId ?? '';
  let result = redirectResults.get(key);
  if (!result) {
    result = (async () => {
      const auth = await beginLogin(tenantId);
      return readRedirect(auth);
    })();
    redirectResults.set(key, result);
    void result.catch(() => {
      if (redirectResults.get(key) === result) redirectResults.delete(key);
    });
  }
  return result;
}
export async function rememberLogin() {
  await setPersistence(await loginAuth(), browserLocalPersistence);
}
export async function forgetLogin() {
  await signOut(await loginAuth());
}
