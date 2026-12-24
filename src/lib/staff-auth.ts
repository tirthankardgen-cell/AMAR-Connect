import { getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, browserLocalPersistence, inMemoryPersistence, setPersistence, signOut } from 'firebase/auth';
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
export async function rememberLogin() {
  await setPersistence(await loginAuth(), browserLocalPersistence);
}
export async function forgetLogin() {
  await signOut(await loginAuth());
}
