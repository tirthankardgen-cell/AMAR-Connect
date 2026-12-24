'use client';
import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from 'react';
import { restoreStaff, staffFetch } from '@/lib/staff-client';
import type { Staff } from '@/lib/staff';
type Workspace = {
  preview: boolean;
  staff: Staff | null;
  online: boolean;
  refreshKey: number;
  refresh: () => void;
  href: (path: string) => string;
};
const Context = createContext<Workspace | null>(null);
export function RestoreStaff({ destination = '/dashboard' }: { destination?: string }) {
  useEffect(() => {
    if (new URLSearchParams(location.hash.slice(1)).has('invite')) return;
    let disposed = false;
    void restoreStaff().then(ok => {
      if (ok && !disposed) location.replace(destination);
    }).catch(() => { /* Leave public pages available during a connection failure. */ });
    return () => { disposed = true; };
  }, [destination]);
  return null;
}
export function WorkspaceProvider({
  children,
  staff = null,
  preview = false,
}: {
  children: ReactNode;
  staff?: Staff | null;
  preview?: boolean;
}) {
  const [online, setOnline] = useState(true),
    [refreshKey, setRefreshKey] = useState(0);
  const refresh = useCallback(() => setRefreshKey((n) => n + 1), []);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    const timer = setTimeout(update, 0);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  useEffect(() => {
    if (preview || !staff) return;
    const abort = new AbortController();
    async function check() {
      if (document.hidden || !navigator.onLine) return;
      try {
        const r = await staffFetch('/api/staff/session', { cache: 'no-store', signal: abort.signal });
        if (r.status === 401 || r.status === 403) {
          location.replace('/login');
          return;
        }
        if (r.ok) {
          const { staff: current } = await r.json();
          if (current.uid !== staff!.uid || current.revision !== staff!.revision) location.reload();
        }
      } catch {
        /* An offline session recovers on focus or reconnect. */
      }
    }
    const restore = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    const tabs = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('amar.staff') : null;
    if (tabs) tabs.onmessage = event => {
      if (event.data === 'signed-out') location.replace('/login');
    };
    const timer = setInterval(check, 30000);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    window.addEventListener('pageshow', restore);
    return () => {
      tabs?.close();
      clearInterval(timer);
      abort.abort();
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      window.removeEventListener('pageshow', restore);
    };
  }, [preview, staff]);
  function href(path: string) {
    if (path === '/') return preview ? '/demo' : '/dashboard/patients';
    return (preview ? '/demo' : '/dashboard') + path;
  }
  return (
    <Context.Provider value={{ preview, staff, online, refreshKey, refresh, href }}>
      {children}
    </Context.Provider>
  );
}
export function useWorkspace() {
  const ctx = useContext(Context);
  if (!ctx) throw Error('Patient workspace required');
  return ctx;
}
export function useCaptureClock(capturedAt: number | null | undefined, live: boolean) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (live && capturedAt != null && t <= capturedAt + 5000)
        timer = setTimeout(tick, Math.max(250, Math.min(60000, capturedAt - t)));
    };
    timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [capturedAt, live]);
  return now;
}
