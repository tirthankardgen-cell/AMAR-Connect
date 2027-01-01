import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorCode, googleErrorMessage, googleRedirectPending, REDIRECT_PENDING_KEY, shouldUseRedirect } from '../src/lib/login-errors.ts';

test('Google sign-in falls back to redirect when the popup is blocked or window.open is unavailable', () => {
  for (const code of ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment']) {
    assert.equal(shouldUseRedirect({ code }), true, code);
  }
  assert.equal(shouldUseRedirect(new Error('window.open is not a function')), true);
  assert.equal(shouldUseRedirect(new Error('TypeError: window.open is not a function')), true);
  assert.equal(shouldUseRedirect({ code: 'auth/invalid-credential' }), false);
  assert.equal(shouldUseRedirect({ code: 'auth/web-storage-unsupported' }), false);
  assert.equal(shouldUseRedirect(new Error('Network error')), false);
  assert.equal(shouldUseRedirect(null), false);
});

test('sign-in errors use readable messages and honour the account-invite hint', () => {
  assert.equal(errorCode({ code: 'auth/popup-blocked' }), 'auth/popup-blocked');
  assert.equal(errorCode(new Error('x')), '');
  assert.equal(errorCode(null), '');
  assert.match(googleErrorMessage('auth/invalid-credential'), /Invalid email or password/);
  assert.match(googleErrorMessage('auth/popup-blocked'), /Allow the Google sign-in popup/);
  assert.equal(googleErrorMessage('auth/email-already-in-use', 'Use existing sign-in'), 'Use existing sign-in');
  assert.match(googleErrorMessage('auth/email-already-in-use'), /Sign in instead/);
  assert.match(googleErrorMessage('auth/redirect-failed'), /Allow popups for this site/);
  assert.match(googleErrorMessage('auth/timeout'), /timed out/);
  assert.match(googleErrorMessage('auth/cookies-blocked'), /Allow cookies/);
  assert.match(googleErrorMessage('auth/network-request-failed'), /connection/);
  assert.match(googleErrorMessage('auth/unknown-code'), /Could not complete sign-in/);
});

test('only an explicit Google redirect consumes the pending sign-in', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const values = new Map<string, string>();
  try {
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true,
      value: { getItem: (key: string) => values.get(key) ?? null } });
    assert.equal(googleRedirectPending(), false);
    values.set(REDIRECT_PENDING_KEY, '1');
    assert.equal(googleRedirectPending(), true);
    values.delete(REDIRECT_PENDING_KEY);
    assert.equal(googleRedirectPending(), false);
    Object.defineProperty(globalThis, 'sessionStorage', { get() { throw Error('Blocked storage'); } });
    assert.equal(googleRedirectPending(), false);
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  }
});
