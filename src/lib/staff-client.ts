import { googleRedirectPending } from './login-errors';

const sessionUrl = '/api/staff/session';
// This hint contains no identity or token. Firebase owns persistence and token refresh.
const remembered = 'amar.staff.signed-in';
export async function rememberStaff(uid: string) {
  // A successful provider login alone does not prove this browser accepted
  // the HttpOnly cookie. Verify it before navigating away from the form.
  const confirmation = await fetch(sessionUrl, { cache: 'no-store', credentials: 'same-origin' });
  if (confirmation.status === 401)
    throw Object.assign(new Error('Staff cookies unavailable.'), { code: 'auth/cookies-blocked' });
  if (!confirmation.ok || (await confirmation.json()).staff?.uid !== uid)
    throw Error('Could not confirm your staff session. Please sign in again.');
  try {
    await (await import('./staff-auth')).rememberLogin();
    localStorage.setItem(remembered, 'yes');
  } catch {
    // Restricted browsers can still use the current verified server session.
  }
}
function serialized<T>(action: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request('amar.staff.session', action) : action();
}
export async function signOutStaff() {
  await serialized(async () => {
    try { localStorage.removeItem(remembered); } catch { /* Storage can be disabled. */ }
    await (await import('./staff-auth')).forgetLogin();
    await staffRequest(sessionUrl, undefined, 'DELETE');
    if (typeof BroadcastChannel !== 'undefined') {
      const tabs = new BroadcastChannel('amar.staff');
      tabs.postMessage('signed-out');
      tabs.close();
    }
  });
}
export async function restoreStaff() {
  if (googleRedirectPending()) return false;
  try {
    if (!localStorage.getItem(remembered)) return false;
  } catch {
    return false;
  }
  return serialized(async () => {
    if (!localStorage.getItem(remembered)) return false;
    const existing = await fetch(sessionUrl, { cache: 'no-store' });
    if (existing.ok) return true;
    if (existing.status === 401) {
      const auth = await (await import('./staff-auth')).loginAuth();
      if (auth.currentUser) {
        const idToken = await auth.currentUser.getIdToken(true);
        const result = await fetch(sessionUrl, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'resume', idToken }),
        });
        if (result.ok) return true;
        if (result.status >= 500) throw Error('Unable to reconnect to the workspace.');
      }
    } else if (existing.status !== 403) throw Error('Unable to reconnect to the workspace.');
    localStorage.removeItem(remembered);
    await (await import('./staff-auth')).forgetLogin();
    return false;
  });
}
// A 401 is returned before a staff operation runs. Retry once after cookie renewal.
export async function staffFetch(url: string, options: RequestInit) {
  const response = await fetch(url, options);
  if (response.status === 401 && (url !== sessionUrl || !options.method || options.method === 'GET')
      && await restoreStaff()) return fetch(url, options);
  return response;
}
export async function staffRequest<T>(
  url: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  signal?: AbortSignal,
): Promise<T> {
  const response = await staffFetch(url, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'The request could not be completed.');
    throw Object.assign(error, { code: result.code, status: response.status });
  }
  return result as T;
}
export function friendly(error: unknown) {
  return error instanceof Error ? error.message : 'Please try again.';
}

async function convertUploadToWebp(file: File): Promise<File> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return file;
  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 2048;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    if (file.type === 'image/webp' && scale === 1) {
      bitmap.close();
      return file;
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const webpBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', 0.84),
    );
    if (!webpBlob || !webpBlob.size || webpBlob.type !== 'image/webp') return file;
    if (webpBlob.size > 8 * 1024 * 1024) return file;
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'patient-image';
    return new File([webpBlob], baseName + '.webp', {
      type: 'image/webp',
      lastModified: file.lastModified,
    });
  } catch {
    return file;
  }
}

export async function uploadPatientImage(url: string, method: 'PATCH' | 'POST', fields: FormData) {
  const rawFile = fields.get('file');
  if (!(rawFile instanceof File) || !rawFile.size || rawFile.size > 8 * 1024 * 1024)
    throw Error('Choose an image up to 8 MiB.');
  const file = await convertUploadToWebp(rawFile);
  fields.set('file', file, file.name);
  async function uploadPart() {
    const response = await staffFetch(url, {
      method,
      body: fields,
      cache: 'no-store',
    });
    if (!response.ok) throw Error((await response.json()).error || 'Upload failed.');
  }
  if (file.size <= 4 * 1024 * 1024) await uploadPart();
  else {
    // Each request fits the hosting provider's body limit. Keep the full image in Storage.
    const half = Math.ceil(file.size / 2);
    fields.set('size', String(file.size));
    fields.set('part', 'first');
    fields.set('file', file.slice(0, half, file.type), 'image-part');
    await uploadPart();
    fields.set('part', 'last');
    fields.set('file', file.slice(half, file.size, file.type), 'image-part');
    await uploadPart();
  }
}
