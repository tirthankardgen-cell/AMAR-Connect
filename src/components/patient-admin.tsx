'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertTriangle, Pencil, Trash2, X } from 'lucide-react';
import { PATIENT_SEXES } from '@/lib/patient-profile';
import { friendly, staffRequest } from '@/lib/staff-client';
import type { Patient } from '@/lib/model';
import { useWorkspace } from './workspace-provider';

export function PatientActions({ patient, edit = false }: { patient: Patient; edit?: boolean }) {
  const { preview, refresh } = useWorkspace(),
    router = useRouter();
  const [editOpen, setEditOpen] = useState(edit && !preview),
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
  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await staffRequest(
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
      setNote('Patient details saved.');
      setEditOpen(false);
      refresh();
    } catch (e) {
      setError(friendly(e));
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
      <button className="button" onClick={() => setEditOpen(true)}>
        <Pencil size={16} /> Edit
      </button>
      <button className="button danger" onClick={() => setDeleteOpen(true)}>
        <Trash2 size={16} /> Delete
      </button>
      {note && (
        <small className="save-status" role="status">
          {note}
        </small>
      )}
      {editOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-patient-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setEditOpen(false);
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
                onClick={() => setEditOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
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
                required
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
                onClick={() => setEditOpen(false)}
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
