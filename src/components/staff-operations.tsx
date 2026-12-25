'use client';
import { useState, type FormEvent } from 'react';
import { staffRequest, friendly, uploadPatientImage } from '@/lib/staff-client';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { dateLabel } from '@/lib/patient-history';
import { PATIENT_SEXES } from '@/lib/patient-profile';
import type { operations } from '@/server/operations';
import { ReportDownload } from './patient-admin';
import { PatientAvatar } from './ui';
type Overview = Awaited<ReturnType<typeof operations>>;
export function StaffOperations({ initial }: { initial: Overview }) {
  const [model, setModel] = useState(initial),
    [query, setQuery] = useState(''),
    [selected, setSelected] = useState(''),
    [form, setForm] = useState<'register' | 'edit' | 'media' | null>(null);
  const [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [request, setRequest] = useState('');
  const debouncedQuery = useDebouncedValue(query, 240);
  const patient = model.patients.find((p) => p.id === selected),
    sites = model.sites.filter((s) => form === 'register' || patient?.sites.includes(s.id));
  const matches = model.patients.filter(p => (p.name + ' ' + p.id + ' ' + (p.displayId ?? '')).toLowerCase().includes(debouncedQuery.trim().toLowerCase()));
  function open(kind: typeof form, id = '') {
    setForm(kind);
    setSelected(id);
    setRequest(crypto.randomUUID());
    window.scrollTo(0, 0);
    setError('');
    setMessage('');
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (form === 'media') {
        fields.set('patient', selected);
        fields.set('requestId', request);
        const date = String(fields.get('captured') || '');
        if (date) fields.set('captured', new Date(date).toISOString());
        await uploadPatientImage('/api/staff/operations', 'POST', fields);
      } else
        await staffRequest('/api/staff/operations', {
          ...Object.fromEntries(fields),
          age: Number(fields.get('age')),
          action: form,
          patient: selected,
          original: patient,
          requestId: request,
        });
      setModel(await staffRequest<Overview>('/api/staff/operations'));
      setForm(null);
      setMessage('Saved to the patient record.');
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
          <h1>Intake & devices</h1>
          <p>{model.sites.map((s) => s.name).join(' · ') || 'No clinics or camps assigned'}</p>
        </div>
        <button
          className="button primary"
          disabled={busy || !model.sites.length}
          onClick={() => open('register')}
        >
          Register patient
        </button>
      </div>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className="save-status" role="status">
          {message}
        </p>
      )}
      {form && (
        <form className="surface staff-card" key={request} onSubmit={submit}>
          <fieldset disabled={busy} className="staff-fields">
            <h2>
              {form === 'media'
                ? 'Attach patient image'
                : form === 'edit'
                  ? 'Edit intake details'
                  : 'Register patient'}
            </h2>
            <label className="field">
              Clinic or camp
              <select required name="site">
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {form === 'media' ? (
              <>
                <label className="field">
                  Image type
                  <select name="kind">
                    <option value="portrait">Patient portrait</option>
                    <option value="prescription">Prescription</option>
                    <option value="injury">Injury photograph</option>
                  </select>
                </label>
                <label className="field">
                  Verified visit ID (optional)
                  <input name="session" />
                </label>
                <label className="field">
                  Caption (optional)
                  <input name="caption" maxLength={200} />
                </label>
                <label className="field">
                  Original capture time (optional)
                  <input type="datetime-local" name="captured" />
                </label>
                <label className="field">
                  Media authorization reference
                  <input name="reference" required />
                </label>
                <label className="field">
                  Image file
                  <input name="file" type="file" required accept="image/jpeg,image/png,image/webp" />
                </label>
              </>
            ) : (
              <>
                <label className="field">
                  Patient name
                  <input required name="name" maxLength={80} defaultValue={patient?.name} />
                </label>
                <label className="field">
                  Age (years)
                  <input
                    type="number"
                    min="0"
                    max="130"
                    required
                    name="age"
                    defaultValue={patient?.age ?? ''}
                  />
                </label>
                <label className="field">
                  Sex
                  <select required name="sex" defaultValue={patient?.sex || ''}>
                    <option value="" disabled>
                      Choose sex
                    </option>
                    {PATIENT_SEXES.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Mobile number
                  <input
                    type="tel"
                    name="mobile"
                    required={form === 'register'}
                    defaultValue={patient?.mobile || ''}
                  />
                </label>
              </>
            )}
            <div className="form-actions">
              <button className="button" type="button" onClick={() => setForm(null)}>
                Cancel
              </button>
              <button className="button primary">
                {busy ? 'Saving…' : form === 'media' ? 'Upload image' : 'Save patient'}
              </button>
            </div>
          </fieldset>
        </form>
      )}
      <div className="surface staff-card">
        <h2>Patients at your sites</h2>
        <label className="field">
          Find by name or ID
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {matches
          .map((p) => (
            <div key={p.id} className="staff-row row-actions">
              <div className="identity">
                <PatientAvatar name={p.name} photo={p.photo} size={42} />
                <div>
                  <strong>{p.name}</strong>
                  <p>
                    {p.displayId ?? p.id}
                    {p.mobile ? ' · ' + p.mobile : ''}
                  </p>
                </div>
              </div>
              <div className="form-actions">
                <button className="button" disabled={busy} onClick={() => open('edit', p.id)}>
                  Edit intake
                </button>
                <button className="button" disabled={busy} onClick={() => open('media', p.id)}>
                  Attach image
                </button>
                <ReportDownload patient={p} compact />
              </div>
            </div>
          ))}
        {!!model.patients.length && !matches.length && <p>No patients match this name or ID.</p>}
        {!model.patients.length && <p>No patients registered at your assigned sites.</p>}
      </div>
      <div className="surface staff-card" id="devices">
        <div className="section-heading">
          <h2>Assigned devices</h2>
          <button
            className="text-button"
            onClick={async () => {
              try {
                setModel(await staffRequest<Overview>('/api/staff/operations'));
              } catch (e) {
                setError(friendly(e));
              }
            }}
          >
            Refresh status
          </button>
        </div>
        {model.devices.map((d) => (
          <div className="staff-row" key={d.id}>
            <strong>{d.name}</strong> · {d.id}
            <p>
              {d.state}
              {d.at ? ' · Last confirmed ' + dateLabel(Date.parse(d.at)) : ''}
            </p>
          </div>
        ))}
        {!model.devices.length && <p>No active devices assigned.</p>}
      </div>
    </section>
  );
}
