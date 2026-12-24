'use client';
import { useEffect, useState } from 'react';
import { useWorkspace } from '@/components/workspace-provider';
import type { DirectoryRow, RecordView } from './clinical';
import { buildVisits } from './patient-history';
import {
  previewCare,
  previewHistory,
  previewPatients,
  previewReading,
  previewSessions,
  previewTranscripts,
} from './preview';
import { staffRequest } from './staff-client';
type Result<T> = { key: string; data: T | null; error: string | null };
async function readDirectory(signal: AbortSignal, onPage: (rows: DirectoryRow[]) => void) {
  const all = new Map<string, DirectoryRow>();
  let after = '';
  do {
    const page = await staffRequest<{ rows: DirectoryRow[]; next: string | null }>(
      '/api/staff/patients?after=' + encodeURIComponent(after),
      undefined,
      'GET',
      signal,
    );
    for (const row of page.rows) all.set(row.patient.id, row);
    after = page.next || '';
    if (after && !signal.aborted) onPage([...all.values()]);
  } while (after);
  return [...all.values()];
}
function useAuthorized<T>(url: string, sample: T | null, collection = false) {
  const { preview, refreshKey } = useWorkspace(),
    key = url + ':' + refreshKey;
  const [result, setResult] = useState<Result<T>>({ key: '', data: null, error: null });
  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>,
      running = false;
    async function load() {
      if (running || controller.signal.aborted) return;
      running = true;
      clearTimeout(timer);
      try {
        const data = collection
          ? ((await readDirectory(controller.signal, (rows) =>
              setResult({ key, data: rows as T, error: null }),
            )) as T)
          : await staffRequest<T>(url, undefined, 'GET', controller.signal);
        if (!controller.signal.aborted) setResult({ key, data, error: null });
      } catch (e) {
        if (!controller.signal.aborted) {
          setResult({ key, data: null, error: e instanceof Error ? e.message : 'Record unavailable.' });
          if (e && typeof e === 'object' && 'status' in e && e.status === 401)
            location.replace('/login');
        }
      } finally {
        running = false;
        if (!controller.signal.aborted) timer = setTimeout(load, 30000);
      }
    }
    void load();
    window.addEventListener('focus', load);
    window.addEventListener('online', load);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('focus', load);
      window.removeEventListener('online', load);
    };
  }, [key, preview, url, collection]);
  if (preview) return { data: sample, error: null, loading: false };
  if (result.key !== key) return { data: null, error: null, loading: true };
  return { ...result, loading: false };
}
const sampleDirectory = previewPatients.map((patient) => ({
  patient,
  latest: previewReading(patient.id),
}));
export function useDirectory() {
  return useAuthorized<DirectoryRow[]>('/api/staff/patients', sampleDirectory, true);
}
export function previewReport(id: string): RecordView | null {
  const p = previewPatients.find((p) => p.id === id);
  const sample = p
    ? {
        report: {
          patient: p,
          visits: buildVisits(
            id,
            previewSessions(id),
            previewHistory(id),
            previewReading(id),
            previewTranscripts(id),
            previewCare(id),
          ),
          preview: true,
        },
        canExport: true,
      }
    : null;
  return sample;
}
export function useRecord(id: string) {
  const { preview } = useWorkspace();
  return useAuthorized<RecordView>('/api/staff/patients/' + encodeURIComponent(id), preview ? previewReport(id) : null);
}
