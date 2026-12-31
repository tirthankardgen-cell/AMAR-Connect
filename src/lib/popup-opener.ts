// Some embedded browsers and webviews do not expose window.open. Firebase's
// popup flow only needs a window handle that opens the auth URL with an opener
// reference, so an anchor click can stand in for window.open.
export function installAnchorPopupOpener(win: Window): (() => void) | null {
  if (typeof win.open === 'function') return null;
  const descriptor = Object.getOwnPropertyDescriptor(win, 'open');
  const doc = win.document;
  const open = (url?: string | URL, target?: string) => {
    const link = doc.createElement('a');
    link.href = typeof url === 'string' ? url : url?.toString() ?? '';
    link.target = target || '_blank';
    link.rel = 'opener';
    link.style.display = 'none';
    doc.body.appendChild(link);
    link.click();
    link.remove();
    return { closed: false, focus() {}, close() {} } as unknown as Window;
  };
  try {
    Object.defineProperty(win, 'open', { configurable: true, writable: true, value: open });
  } catch {
    try {
      (win as unknown as { open: typeof open }).open = open;
    } catch {
      return null;
    }
    if ((win as unknown as { open: unknown }).open !== open) return null;
  }
  return () => {
    try {
      if (descriptor) Object.defineProperty(win, 'open', descriptor);
      else delete (win as unknown as { open?: unknown }).open;
    } catch {
      // The page is leaving or the property became locked; nothing to restore.
    }
  };
}
