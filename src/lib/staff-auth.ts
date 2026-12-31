import { getApps, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  getRedirectResult,
  browserLocalPersistence,
  inMemoryPersistence,
  setPersistence,
  signInWithRedirect,
  signOut,
  type Auth,
  type AuthProvider,
  type UserCredential,
} from 'firebase/auth';
import { firebaseConfig } from './firebase';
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
// Some embedded browsers and webviews do not provide window.open or block
// popups. A full-page redirect uses Firebase's session-scoped redirect state;
// the signed-in user is kept in memory until the staff session is verified.
export async function beginRedirect(auth: Auth, provider: AuthProvider) {
  await setPersistence(auth, inMemoryPersistence);
  await signInWithRedirect(auth, provider);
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
      return getRedirectResult(auth);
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
