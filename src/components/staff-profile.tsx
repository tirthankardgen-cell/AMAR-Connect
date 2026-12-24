'use client';
import { useState, type FormEvent } from 'react';
import { ProfileFields } from './staff-login';
import { staffTitles, staffTitle, type Staff } from '@/lib/staff';
import { friendly, staffRequest } from '@/lib/staff-client';
export function StaffProfile({
  initial,
  siteNames,
}: {
  initial: Staff;
  siteNames: Record<string, string>;
}) {
  const [staff, setStaff] = useState(initial),
    [editing, setEditing] = useState(false),
    [value, setValue] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState('');
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await staffRequest('/api/staff/profile', { ...value, revision: staff.revision });
      const { staff: updated } = await staffRequest<{ staff: Staff }>('/api/staff/session');
      setStaff(updated);
      setValue(updated);
      setEditing(false);
      setNote('Profile saved.');
    } catch (e) {
      setError(friendly(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="staff-page">
      <div className="page-heading">
        <div>
          <h1>My account</h1>
          <p>{staff.email}</p>
        </div>
        {!editing && (
          <button
            className="button"
            onClick={() => {
              setValue(staff);
              setEditing(true);
              setNote('');
            }}
          >
            Edit profile
          </button>
        )}
      </div>
      {staff.status === 'pending' && (
        <p className="notice">
          Your administrator will review your request before you can use the workspace.
        </p>
      )}
      {editing ? (
        <form className="surface staff-card" onSubmit={save}>
          <fieldset className="staff-fields" disabled={busy}>
            <ProfileFields
              doctor={staff.role === 'doctor' && !staff.byRequest}
              value={value}
              change={(p) => setValue({ ...value, ...p })}
            />
            {staff.role === 'doctor' && (
              <p className="muted">
                Changing these details sends your profile back for approval.
              </p>
            )}
            <div className="form-actions">
              <button type="button" className="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
              <button className="button primary">Save profile</button>
            </div>
          </fieldset>
        </form>
      ) : (
        <dl className="surface facts">
          {[
            ['Full name', staff.name],
            ['Role', staffTitles[staffTitle(staff)]],
            [
              'Status',
              { pending: 'Awaiting approval', active: 'Active', disabled: 'Disabled' }[staff.status],
            ],
            ...(staff.role === 'doctor' && !staff.byRequest
              ? [
                  ['Specialty', staff.specialty],
                  ['Medical registration number', staff.registration],
                  ['Registration authority', staff.council],
                ]
              : []),
            [
              'Assigned clinics or camps',
              staff.sites.map((id) => siteNames[id] || id).join(', ') || 'None assigned',
            ],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {note && (
        <p className="save-status" role="status">
          {note}
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
