'use client';
import Link from 'next/link';
import Image from 'next/image';
import { useState } from 'react';
import { LoaderCircle, UsersRound } from 'lucide-react';
import { initials } from '@/lib/model';
import { useWorkspace } from './workspace-provider';
import type { DataError } from '@/lib/firebase';

export function mediaWebpUrl(url: string, width?: number): string {
  if (!url.startsWith('/api/staff/media/')) return url;
  const separator = url.includes('?') ? '&' : '?';
  return url + separator + 'format=webp' + (width ? '&w=' + width : '');
}
export function PatientAvatar({
  name,
  photo,
  size = 42,
  className = 'avatar',
}: {
  name: string;
  photo?: string | null;
  size?: number;
  className?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = photo ? mediaWebpUrl(photo, size * 2) : null;
  if (!src || failedSrc === src) {
    return <span className={className}>{initials(name)}</span>;
  }
  return (
    <span className={className + ' avatar-photo'}>
      <Image
        unoptimized
        loading="lazy"
        decoding="async"
        src={src}
        width={size}
        height={size}
        alt={name}
        onError={() => setFailedSrc(src)}
      />
    </span>
  );
}
export function StatusPill({ status }: { status: string }) {
  const labels: Record<string, string> = { sample: 'Sample data', monitoring: 'Monitoring',
    recorded: 'Recorded', stale: 'No recent data', waiting: 'No readings', unknown: 'Checking' };
  return <span className={`status-pill ${status}`}><span />{labels[status] ?? status}</span>;
}
export function DataMessage({ error, empty = false, missing = false }: {
  error?: DataError | null; empty?: boolean; missing?: boolean;
}) {
  const { refresh, href } = useWorkspace();
  return <div className="empty" role={error ? 'status' : undefined}>
    <div className="empty-symbol"><UsersRound size={25}/></div>
    <h2>{missing ? 'Patient not found' : empty ? 'No patients registered yet'
      : 'Patient records unavailable'}</h2>
    <p>{missing ? 'This patient record is not available in the selected workspace.'
      : empty ? 'Patients registered at intake or synchronized from a device appear here.'
      : error?.message ?? 'Your records are not available yet.'}</p>
    <div className="flex justify-center flex-wrap gap-2">
      {missing ? <Link className="button" href={href('/')}>Back to patients</Link> : <button className="button" onClick={refresh}>Try again</button>}
    </div>
  </div>;
}
export function LoadingPanel({ label = 'Loading patient records' }: { label?: string }) {
  return <div className="empty" role="status"><LoaderCircle className="mx-auto mb-6 mint animate-spin" size={24}/>
    <p>{label}</p><div className="loading-block mx-auto max-w-64"/><div className="loading-block mx-auto max-w-48 mt-3"/></div>;
}
export function LaunchScreen() {
  return <div className="min-h-screen grid place-items-center"><div className="text-center">
    <Image className="mx-auto mb-5" src="/amar-logo.png" width={256} height={107} loading="lazy" alt="AMAR — Automated Medical Assessment & Recording" />
    <LoaderCircle className="mx-auto mint animate-spin" size={22}/>
    <p className="text-xs muted mt-5">Opening AMAR Connect</p></div></div>;
}
