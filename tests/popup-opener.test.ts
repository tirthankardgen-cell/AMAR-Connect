import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installAnchorPopupOpener } from '../src/lib/popup-opener.ts';

function makeWindow(openImpl?: unknown) {
  const clicks: Array<Record<string, unknown>> = [];
  const removed: unknown[] = [];
  const appended: unknown[] = [];
  const link = {
    href: '',
    target: '',
    rel: '',
    style: { display: '' },
    click() {
      clicks.push({ ...this, style: { ...this.style } });
    },
    remove() {
      removed.push(this);
    },
  };
  const doc = {
    createElement(tag: string) {
      assert.equal(tag, 'a');
      return link;
    },
    body: {
      appendChild(el: unknown) {
        appended.push(el);
      },
    },
  };
  const win: Record<string, unknown> = { document: doc };
  if (openImpl !== undefined) win.open = openImpl;
  return { win, clicks, removed, appended };
}

test('anchor popup fallback leaves a working window.open alone', () => {
  const original = () => null;
  const { win } = makeWindow(original);
  assert.equal(installAnchorPopupOpener(win as unknown as Window), null);
  assert.equal(win.open, original);
});

test('anchor popup fallback opens the auth URL with an opener and restores window.open', () => {
  const { win, clicks, removed, appended } = makeWindow();
  const restore = installAnchorPopupOpener(win as unknown as Window);
  assert.equal(typeof restore, 'function');
  assert.equal(typeof win.open, 'function');
  const popup = (win.open as (url: string, target?: string) => { closed: boolean })(
    'https://immortals-3.firebaseapp.com/__/auth/handler?x=1',
    'auth-popup',
  );
  assert.equal(popup.closed, false);
  assert.equal(clicks.length, 1);
  assert.equal(clicks[0].href, 'https://immortals-3.firebaseapp.com/__/auth/handler?x=1');
  assert.equal(clicks[0].target, 'auth-popup');
  assert.equal(clicks[0].rel, 'opener');
  assert.deepEqual(clicks[0].style, { display: 'none' });
  assert.equal(appended.length, 1);
  assert.equal(removed.length, 1);
  restore!();
  assert.equal(win.open, undefined);
});
