export function errorCode(e: unknown) {
  return e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
}

const REDIRECT_CODES = [
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
];

export function shouldUseRedirect(e: unknown) {
  const code = errorCode(e);
  const message = e instanceof Error ? e.message : '';
  return REDIRECT_CODES.includes(code) || /window\.open is not a function/i.test(message);
}

export function googleErrorMessage(code: string, emailAlready = 'Email already registered. Sign in instead.') {
  const messages: Record<string, string> = {
    'auth/invalid-credential': 'Invalid email or password.',
    'auth/weak-password': 'Use a password of at least 8 characters.',
    'auth/email-already-in-use': emailAlready,
    'auth/popup-blocked': 'Allow the Google sign-in popup and try again.',
    'auth/popup-closed-by-user': 'Sign-in window closed.',
    'auth/unauthorized-domain': 'This domain is not authorized for sign-in.',
    'auth/too-many-requests': 'Too many attempts. Try again shortly.',
    'auth/operation-not-allowed': 'Sign-in provider unavailable. Contact your administrator.',
    'auth/web-storage-unsupported': 'This browser blocks the storage required for sign-in. Open the site in a standard browser.',
    'auth/redirect-failed': 'Google sign-in did not complete in this browser. Allow popups for this site and try again.',
    'auth/timeout': 'Google sign-in timed out. Close any open Google sign-in windows and try again.',
  };
  return messages[code] || 'Could not complete sign-in. Please try again.';
}
