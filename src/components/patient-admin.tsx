'use client';
import Image from 'next/image';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { previewReport } from '@/lib/use-patients';
import type { ReportScope } from '@/lib/patient-history';
import { reportForScope, type VitalReport } from '@/lib/vital-signs';
import { AlertTriangle, Download, LoaderCircle, Pencil, Trash2, X } from 'lucide-react';
import { PATIENT_SEXES } from '@/lib/patient-profile';
import { friendly, staffRequest, uploadPatientImage } from '@/lib/staff-client';
import type { Patient } from '@/lib/model';
import { mediaWebpUrl } from './ui';
import { useWorkspace } from './workspace-provider';

export function ReportDownload({ patient, compact = false, canExport = true }: {
  patient: Pick<Patient, 'id' | 'name'>; compact?: boolean; canExport?: boolean;
}) {
  const { preview, staff, online } = useWorkspace();
  const [busy, setBusy] = useState<ReportScope | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [error, setError] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    function close(event: MouseEvent) {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') setMenuOpen(false);
    }
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', key);
    };
  }, [menuOpen]);
  async function download(scope: ReportScope) {
    if (busy || !canExport) return;
    setMenuOpen(false);
    setBusy(scope);
    setError('');
    try {
      const demo = preview ? previewReport(patient.id)?.report : null;
      const report = preview ? (demo && reportForScope(demo, scope)) :
        await staffRequest<VitalReport>('/api/staff/patients/' + encodeURIComponent(patient.id), { scope });
      if (!report || report.preview !== preview || report.patient.id !== patient.id) throw Error();
      const { downloadReport } = await import('@/lib/patient-pdf');
      await downloadReport(report, scope);
    } catch (e) {
      setError(e instanceof Error && 'status' in e ? friendly(e) : 'Could not prepare the PDF. Check your connection and try again.');
    } finally { setBusy(null); }
  }
  const reason = !canExport ? 'PDF reports unavailable. Check export permission and record completeness.'
    : !online ? 'Reconnect to download the report.' : error;
  const disabled = !canExport || !!busy || !online;
  const status = reason && <small role="status">{reason}
    {!canExport && staff?.role === 'super_admin' && <Link href={'/dashboard/admin?tab=grants&patient=' + encodeURIComponent(patient.id)}>Review patient access</Link>}
  </small>;
  if (compact) return <div className="export-control compact" ref={menuRef}>
    <button type="button" className="button" disabled={disabled} aria-haspopup="menu" aria-expanded={menuOpen}
      aria-label={'Choose PDF report for ' + patient.name + ', ' + patient.id}
      title="Download vital signs from the latest visit or all visits" onClick={() => setMenuOpen(open => !open)}>
      {busy ? <LoaderCircle className="animate-spin" size={16}/> : <Download size={16}/>}
      {busy ? 'Preparing…' : 'PDF'}
    </button>
    {menuOpen && <div className="export-menu" role="menu" aria-label={'Report options for ' + patient.name}>
      <button type="button" role="menuitem" className="button" onClick={() => void download('latest')}>Latest report</button>
      <button type="button" role="menuitem" className="button" onClick={() => void download('full')}>Full report</button>
    </div>}
    {status}
  </div>;
  return <div className="export-control">
    <div className="export-buttons">
      <button type="button" className="button" disabled={disabled}
        aria-label={'Download latest report PDF for ' + patient.name + ', ' + patient.id}
        title="Vital signs from the latest visit with readings" onClick={() => void download('latest')}>
        {busy === 'latest' ? <LoaderCircle className="animate-spin" size={16}/> : <Download size={16}/>}
        {busy === 'latest' ? 'Preparing…' : 'Latest report'}
      </button>
      <button type="button" className="button primary" disabled={disabled}
        aria-label={'Download full report PDF for ' + patient.name + ', ' + patient.id}
        title="Vital signs from all visits" onClick={() => void download('full')}>
        {busy === 'full' ? <LoaderCircle className="animate-spin" size={16}/> : <Download size={16}/>}
        {busy === 'full' ? 'Preparing…' : 'Full report'}
      </button>
    </div>
    {status}
  </div>;
}

export function PatientActions({ patient, edit = false, canUploadPortrait = false }: {
  patient: Patient; edit?: boolean; canUploadPortrait?: boolean;
}) {
  const { preview, refresh } = useWorkspace(),
    router = useRouter();
  const query = useSearchParams();
  const [photo, setPhoto] = useState<{ url: string; request: string } | null>(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);
  const [editOpen, setEditOpen] = useState(false),
    [deleteOpen, setDeleteOpen] = useState(false),
    [confirm, setConfirm] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState('');
  if (preview) return null;
  const url = '/api/staff/patients/' + encodeURIComponent(patient.id),
    sexes = PATIENT_SEXES.includes(patient.sex as (typeof PATIENT_SEXES)[number])
      ? PATIENT_SEXES
      : ([patient.sex, ...PATIENT_SEXES] as readonly string[]);
  function closeEdit() {
    setEditOpen(false);
    setPhoto(null);
    setError('');
    if (query.has('edit')) {
      const location = new URL(window.location.href);
      location.searchParams.delete('edit');
      window.history.replaceState(null, '', location);
    }
  }
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    let edited = false;
    try {
      const changed = form.get('name') !== patient.name || form.get('age') !== String(patient.age ?? '') ||
        form.get('sex') !== patient.sex || form.get('mobile') !== (patient.mobile ?? '');
      if (changed && !form.get('age')) throw Error('Enter the age to update patient details.');
      if (changed) await staffRequest(
        url,
        {
          name: form.get('name'),
          age: Number(form.get('age')),
          sex: form.get('sex'),
          mobile: form.get('mobile'),
          original: {
            name: patient.name,
            age: patient.age,
            sex: patient.sex,
            mobile: patient.mobile || '',
          },
        },
        'PATCH',
      );
      edited = changed;
      if (photo) {
        const image = new FormData();
        image.set('file', form.get('file')!);
        image.set('kind', 'portrait');
        image.set('requestId', photo.request);
        image.set('consent', String(form.get('consent')));
        await uploadPatientImage(url, 'PATCH', image);
      }
      closeEdit();
      setNote('Patient details saved.');
      refresh();
    } catch (e) {
      setError((edited ? 'Details saved. The photo upload failed. ' : '') + friendly(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await staffRequest(url, undefined, 'DELETE');
      router.push('/dashboard/patients');
    } catch (e) {
      setError(friendly(e));
      setBusy(false);
    }
  }
  return (
    <div className="record-actions">
      <button className="button" onClick={() => { setError(''); setEditOpen(true); }}>
        <Pencil size={16} /> Edit
      </button>
      <button className="button danger" onClick={() => { setConfirm(''); setError(''); setDeleteOpen(true); }}>
        <Trash2 size={16} /> Delete
      </button>
      {note && (
        <small className="save-status" role="status">
          {note}
        </small>
      )}
      {(editOpen || (edit && query.get('edit') === '1')) && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-patient-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) closeEdit();
          }}
        >
          <form className="surface staff-card staff-fields modal-card" onSubmit={save}>
            <div className="modal-heading">
              <h2 id="edit-patient-title">Edit patient details</h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Close"
                disabled={busy}
                onClick={closeEdit}
              >
                <X size={16} />
              </button>
            </div>
            {canUploadPortrait && <div className="portrait-picker">
              {(photo?.url || patient.photo) && <Image src={photo?.url || mediaWebpUrl(patient.photo!, 128)} alt="Profile photo preview"
                width={64} height={64} loading="lazy" decoding="async" unoptimized/>}
              <label className="field">{patient.photo ? 'Replace profile photo' : 'Add profile photo'}
                <input type="file" name="file" accept="image/jpeg,image/png,image/webp" disabled={busy}
                  onChange={e => {
                    setError('');
                    const file = e.target.files?.[0];
                    if (!file) return setPhoto(null);
                    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || !file.size || file.size > 8 * 1024 * 1024) {
                      e.target.value = ''; setPhoto(null);
                      return setError('Choose a JPEG, PNG or WebP image up to 8 MiB.');
                    }
                    setPhoto({ url: URL.createObjectURL(file), request: crypto.randomUUID() });
                  }}/>
                <small>JPEG, PNG or WebP · Up to 8 MiB</small>
              </label>
              {photo && <label key={photo.request}><input type="checkbox" name="consent" value="confirmed" required/> I have permission to add this photo.</label>}
            </div>}
            <label className="field">
              Full name
              <input name="name" required maxLength={80} defaultValue={patient.name} />
            </label>
            <label className="field">
              Age
              <input
                name="age"
                type="number"
                min={0}
                max={130}
                required={!photo || patient.age !== null}
                defaultValue={patient.age ?? ''}
              />
            </label>
            <label className="field">
              Sex
              <select name="sex" defaultValue={patient.sex}>
                {sexes.map((sex) => (
                  <option key={sex} value={sex}>
                    {sex}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Mobile number
              <input
                name="mobile"
                inputMode="tel"
                maxLength={32}
                defaultValue={patient.mobile ?? ''}
                placeholder="Optional"
              />
            </label>
            {error && (
              <p role="alert" className="notice">
                {error}
              </p>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={closeEdit}
              >
                Cancel
              </button>
              <button className="button primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save details'}
              </button>
            </div>
          </form>
        </div>
      )}
      {deleteOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-patient-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setDeleteOpen(false);
          }}
        >
          <div className="surface staff-card modal-card">
            <div className="modal-heading">
              <h2 id="delete-patient-title">
                <AlertTriangle size={20} /> Delete this patient?
              </h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Close"
                disabled={busy}
                onClick={() => setDeleteOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <p>
              This permanently removes the profile, every visit, reading, transcript, care entry,
              image and access grant for <strong>{patient.name}</strong>. It cannot be undone.
            </p>
            <label className="field">
              Type <code>{patient.id}</code> to confirm
              <input
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="off"
                aria-label="Patient ID confirmation"
              />
            </label>
            {error && (
              <p role="alert" className="notice">
                {error}
              </p>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={() => setDeleteOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button danger"
                disabled={busy || confirm !== patient.id}
                onClick={() => void remove()}
              >
                {busy ? 'Deleting…' : 'Delete permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
