function blocked() {
  return Object.assign(new Error('Could not open the Google sign-in window.'), { code: 'auth/popup-blocked' });
}

// Start inside the user gesture, before Firebase's asynchronous setup. Only
// embedded browsers missing window.open need this short-lived local page.
export function openGoogleTab(win: Window): Promise<Window> | null {
  if (typeof win.open === 'function') return null;
  const key = 'amar-popup-' + win.crypto.randomUUID();
  return new Promise((resolve, reject) => {
    function cleanup() {
      win.removeEventListener('message', ready);
      win.clearTimeout(timeout);
    }
    function ready(e: MessageEvent) {
      if (e.origin !== win.location.origin || e.data !== key || !e.source || !('opener' in e.source) ||
          e.source.opener !== win) return;
      cleanup();
      resolve(e.source);
    }
    const timeout = win.setTimeout(() => { cleanup(); reject(blocked()); }, 8000);
    win.addEventListener('message', ready);
    const link = win.document.createElement('a');
    link.href = '/google-popup.html#' + key;
    link.target = '_blank';
    link.rel = 'opener';
    link.style.display = 'none';
    win.document.body.appendChild(link);
    try {
      link.click();
    } catch {
      cleanup();
      reject(blocked());
    } finally {
      link.remove();
    }
  });
}

// Give Firebase the real handle so it can detect cancellation and close the
// tab after sign-in. Restore the browser API as soon as the SDK calls it.
export function installTabOpener(win: Window, tab: Window, handler: string) {
  const original = Object.getOwnPropertyDescriptor(win, 'open');
  function restore() {
    if (win.open !== open) return;
    if (original) Object.defineProperty(win, 'open', original);
    else Reflect.deleteProperty(win, 'open');
  }
  function open(url?: string | URL) {
    if (!url || tab.closed) return null;
    const target = new URL(url, win.location.origin);
    if (target.origin + target.pathname !== handler) return null;
    restore();
    tab.location.replace(target.href);
    return tab;
  }
  try {
    Object.defineProperty(win, 'open', { configurable: true, writable: true, value: open });
  } catch {
    throw blocked();
  }
  return restore;
}
