import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installTabOpener, openGoogleTab } from '../src/lib/popup-opener.ts';

const handler = 'https://demo-immortals.firebaseapp.com/__/auth/handler';
function makeWindow() {
  const clicks: string[] = [], navigations: string[] = [];
  let notify: ((e: MessageEvent) => void) | null = null;
  const link = {
    href: '', target: '', rel: '', style: { display: '' },
    click() { clicks.push(this.href); }, remove() {},
  };
  const win = {
    document: { createElement: () => link, body: { appendChild() {} } },
    location: { origin: 'https://sample.test' }, crypto: { randomUUID: () => 'sample' },
    addEventListener(_type: string, fn: (e: MessageEvent) => void) { notify = fn; },
    removeEventListener() { notify = null; },
    setTimeout, clearTimeout,
  } as unknown as Window;
  const tab = {
    opener: win, closed: false, location: { replace(url: string) { navigations.push(url); } },
  } as unknown as Window;
  function message(origin: string, data: string, source = tab) {
    notify?.({ data, source, origin } as MessageEvent);
  }
  return { win, tab, clicks, link, message, navigations };
}

test('a native popup goes directly through Firebase', () => {
  const { win, clicks } = makeWindow();
  win.open = () => null;
  assert.equal(openGoogleTab(win), null);
  assert.deepEqual(clicks, []);
});

test('a missing popup API uses a same-origin page, then gives Firebase the real tab and restores the API', async () => {
  const { win, tab, clicks, link, message, navigations } = makeWindow();
  const ready = openGoogleTab(win)!;
  assert.deepEqual(clicks, ['/google-popup.html#amar-popup-sample']);
  assert.equal(link.rel, 'opener');
  assert.equal(link.target, '_blank');
  const other = { opener: win } as unknown as Window;
  message('https://elsewhere.test', 'amar-popup-sample', other);
  message(win.location.origin, 'different', other);
  message(win.location.origin, 'amar-popup-sample');
  assert.equal(await ready, tab);
  const restore = installTabOpener(win, tab, handler);
  assert.equal(win.open('https://elsewhere.test/__/auth/handler'), null);
  assert.equal(win.open(handler + '?providerId=google.com'), tab);
  assert.deepEqual(navigations, [handler + '?providerId=google.com']);
  assert.equal(win.open, undefined);
  restore();
  assert.equal(win.open, undefined);
});

test('popup setup can be cancelled before Firebase opens the handler', () => {
  const { win, tab } = makeWindow();
  const restore = installTabOpener(win, tab, handler);
  restore();
  assert.equal(win.open, undefined);
});
