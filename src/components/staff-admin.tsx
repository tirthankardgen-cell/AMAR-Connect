'use client';
import { useState, type FormEvent } from 'react';
import { Copy, UserPlus } from 'lucide-react';
import { roleNames, roles, sections, type Role, type Staff } from '@/lib/staff';
import { staffRequest, friendly } from '@/lib/staff-client';
import type { adminOverview } from '@/server/administration';
type Overview = Awaited<ReturnType<typeof adminOverview>>;
const labels = {
  staff: 'Staff profiles',
  sites: 'Clinics and devices',
  grants: 'Patient access',
  audit: 'Audit activity',
};
const stamp = (v: number | null) => (v ? new Date(v).toLocaleString() : 'Time unknown');
function data(form: HTMLFormElement) {
  return Object.fromEntries(new FormData(form)) as Record<string, string>;
}
function RoleSelect({ value, change }: { value: Role; change: (v: Role) => void }) {
  return (
    <label className="field">
      Role
      <select value={value} onChange={(e) => change(e.target.value as Role)}>
        {roles.map((r) => (
          <option key={r} value={r}>
            {roleNames[r]}
          </option>
        ))}
      </select>
    </label>
  );
}
function Sites({ sites, selected = [] }: { sites: Overview['sites']; selected?: string[] }) {
  return (
    <fieldset className="check-options">
      <legend>Assigned clinics or camps</legend>
      {sites.map((s) => (
        <label key={s.id}>
          <input type="checkbox" name="sites" value={s.id} defaultChecked={selected.includes(s.id)} />
          {s.name}
        </label>
      ))}
    </fieldset>
  );
}
function MemberForm({
  member,
  sites,
  save,
}: {
  member: Staff;
  sites: Overview['sites'];
  save: (v: Record<string, unknown>) => Promise<boolean>;
}) {
  const [role, setRole] = useState(member.role),
    [status, setStatus] = useState(member.status);
  return (
    <form
      className="staff-fields member-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        await save({
          action: 'membership',
          uid: member.uid,
          revision: member.revision,
          role,
          status,
          sites: f.getAll('sites'),
          verification: f.get('verification'),
        });
      }}
    >
      <p>{member.email}</p>
      {member.role === 'doctor' && (
        <dl className="facts">
          <div>
            <dt>Specialty</dt>
            <dd>{member.specialty}</dd>
          </div>
          <div>
            <dt>Medical registration</dt>
            <dd>{member.registration}</dd>
          </div>
          <div>
            <dt>Registration authority</dt>
            <dd>{member.council}</dd>
          </div>
        </dl>
      )}
      <RoleSelect value={role} change={setRole} />
      <Sites sites={sites} selected={member.sites} />
      <label className="field">
        Profile status
        <select value={status} onChange={(e) => setStatus(e.target.value as Staff['status'])}>
          <option value="pending">Awaiting verification</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
        </select>
      </label>
      {role === 'doctor' && status === 'active' && (
        <label className="field">
          Clinician verification reference
          <input name="verification" required maxLength={160} />
        </label>
      )}
      <button className="button primary">Save membership</button>
    </form>
  );
}
export function StaffAdmin({ initial, actor }: { initial: Overview; actor: string }) {
  const [model, setModel] = useState(initial),
    [tab, setTab] = useState<keyof typeof labels>('staff'),
    [inviteOpen, setInviteOpen] = useState(false);
  const [role, setRole] = useState<Role>('doctor'),
    [link, setLink] = useState(''),
    [error, setError] = useState(''),
    [note, setNote] = useState(''),
    [busy, setBusy] = useState(false);
  async function save(input: Record<string, unknown>) {
    if (busy) return false;
    setBusy(true);
    setNote('');
    setError('');
    try {
      const result = await staffRequest<{ invite?: string }>('/api/staff/admin', input);
      if (result.invite) {
        setLink(location.origin + '/login#invite=' + result.invite);
        setInviteOpen(false);
      }
      setModel(await staffRequest<Overview>('/api/staff/admin'));
      setNote(
        result.invite
          ? 'Invitation created. Share the link privately with the invited person.'
          : 'Changes saved.',
      );
      return true;
    } catch (e) {
      setError(friendly(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    await save({ action: 'invite', email: f.get('email'), sites: f.getAll('sites'), role });
  }
  const options = model.sites.map((s) => (
    <option key={s.id} value={s.id}>
      {s.name}
    </option>
  ));
  return (
    <section className="staff-page">
      <div className="page-heading">
        <div>
          <h1>Staff and access</h1>
          <p>Manage staff invitations, approvals and clinic access.</p>
        </div>
        <button
          className="button primary"
          onClick={() => {
            setTab('staff');
            setRole('doctor');
            setInviteOpen(true);
            setLink('');
          }}
        >
          <UserPlus size={16} />
          Invite doctor or staff
        </button>
      </div>
      <nav aria-label="Administration" className="staff-tabs">
        {Object.entries(labels).map(([k, v]) => (
          <button
            key={k}
            aria-pressed={tab === k}
            onClick={() => {
              setTab(k as keyof typeof labels);
              setError('');
              setNote('');
            }}
          >
            {v}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="save-status">
          {note}
        </p>
      )}
      <fieldset disabled={busy} className="admin-content">
        {tab === 'staff' && (
          <>
            {inviteOpen && (
              <form className="surface staff-card staff-fields" onSubmit={invite}>
                <h2>New staff invitation</h2>
                <label className="field">
                  Work email
                  <input required type="email" name="email" autoComplete="off" />
                </label>
                <RoleSelect value={role} change={setRole} />
                <Sites sites={model.sites} />
                {!model.sites.length && role !== 'super_admin' && (
                  <button type="button" className="text-button" onClick={() => setTab('sites')}>
                    Add a clinic or camp first
                  </button>
                )}
                <div className="form-actions">
                  <button type="button" className="button" onClick={() => setInviteOpen(false)}>
                    Cancel
                  </button>
                  <button className="button primary">Create invitation</button>
                </div>
              </form>
            )}
            {link && (
              <div className="surface staff-card">
                <label className="field">
                  One-time invitation link
                  <input readOnly value={link} onFocus={(e) => e.target.select()} />
                </label>
                <div className="form-actions">
                  <button
                    className="text-button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(link);
                        setNote('Link copied.');
                      } catch {
                        setNote('Select and copy the invitation link above.');
                      }
                    }}
                  >
                    <Copy size={15} /> Copy link
                  </button>
                  <button className="text-button" onClick={() => setLink('')}>
                    Hide link
                  </button>
                </div>
              </div>
            )}
            <div className="surface staff-card">
              <h2>Staff profiles</h2>
              {model.members.map((m) => (
                <details className="staff-row" key={m.uid + '-' + m.revision}>
                  <summary>
                    <strong>{m.name}</strong>
                    <span>
                      {roleNames[m.role]} · {m.status}
                    </span>
                  </summary>
                  {m.uid === actor ? (
                    <p>{m.email} · Your account</p>
                  ) : (
                    <MemberForm member={m} sites={model.sites} save={save} />
                  )}
                </details>
              ))}
            </div>
            <div className="surface staff-card">
              <h2>Open invitations</h2>
              {!model.invitations.length && <p>No open invitations.</p>}
              {model.invitations.map((i) => (
                <div className="staff-row row-actions" key={i.email}>
                  <div>
                    <strong>{i.email}</strong>
                    <p>
                      {roleNames[i.role as Role]} · Expires {stamp(i.expires)}
                    </p>
                  </div>
                  <button
                    className="button"
                    onClick={() => save({ action: 'revokeInvite', email: i.email })}
                  >
                    Revoke invitation
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
        {tab === 'sites' && (
          <>
            <form
              className="surface staff-card staff-fields"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = e.currentTarget;
                if (await save({ action: 'site', ...data(f) })) f.reset();
              }}
            >
              <h2>Add or update a clinic or camp</h2>
              <label className="field">
                Site ID
                <input name="id" required />
              </label>
              <label className="field">
                Clinic or camp name
                <input name="name" required />
              </label>
              <button className="button primary">Save site</button>
              {model.sites.map((s) => (
                <p key={s.id}>
                  {s.name} · {s.id}
                </p>
              ))}
            </form>
            <form
              className="surface staff-card staff-fields"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = e.currentTarget,
                  v = data(f);
                if (await save({ action: 'device', ...v, retired: v.retired === 'on' })) f.reset();
              }}
            >
              <h2>Register or update a device</h2>
              <label className="field">
                Device ID
                <input name="id" required />
              </label>
              <label className="field">
                Device name
                <input name="name" required />
              </label>
              <label className="field">
                Clinic or camp
                <select required name="site">
                  {options}
                </select>
              </label>
              <label className="field">
                Assigned operator
                <select name="assigned">
                  <option value="">Unassigned</option>
                  {model.members
                    .filter((m) => m.role === 'device_operator' && m.status === 'active')
                    .map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                <input type="checkbox" name="retired" /> Retire device
              </label>
              <button className="button primary">Save device</button>
              {model.devices.map((d) => (
                <p key={d.id}>
                  {d.name} · {d.id} · {d.site}
                  {d.retired ? ' · Retired' : ''}
                </p>
              ))}
            </form>
          </>
        )}
        {tab === 'grants' && (
          <>
            <form
              className="surface staff-card staff-fields"
              onSubmit={async (e) => {
                e.preventDefault();
                const f = e.currentTarget,
                  v = data(f);
                if (
                  await save({
                    ...v,
                    action: 'grant',
                    sections: new FormData(f).getAll('sections'),
                    visits: v.visits
                      .split(/[,\n]/)
                      .map((s) => s.trim())
                      .filter(Boolean),
                    expires: Date.parse(v.expires),
                    allVisits: v.allVisits === 'on',
                    export: v.export === 'on',
                  })
                )
                  f.reset();
              }}
            >
              <h2>Authorize patient access</h2>
              <p>
                An active doctor already opens every registered patient. A grant narrows this
                patient record to the selected sections and visits, records the consent reference
                and controls full-history PDF export.
              </p>
              <label className="field">
                Patient ID
                <input name="patient" required />
              </label>
              <label className="field">
                Authorized clinic or camp
                <select name="site" required>
                  {options}
                </select>
              </label>
              <label className="field">
                Eligible doctor
                <select name="doctor">
                  <option value="">Approved doctors at this site</option>
                  {model.members
                    .filter((m) => m.role === 'doctor' && m.status === 'active')
                    .map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </label>
              <fieldset className="check-options">
                <legend>Authorized information (all selected by default)</legend>
                {sections.map((s) => (
                  <label key={s}>
                    <input type="checkbox" name="sections" value={s} defaultChecked /> {s}
                  </label>
                ))}
              </fieldset>
              <label className="field">
                Verified visit IDs at this site
                <textarea name="visits" placeholder="One monitoring session ID per line" />
              </label>
              <label>
                <input name="allVisits" type="checkbox" defaultChecked /> Include all visits at this
                site, including captures without a per-visit site mapping
              </label>
              <label>
                <input name="export" type="checkbox" /> Permit full-history PDF when the entire record is
                authorized
              </label>
              <label className="field">
                Consent or authorization reference
                <input name="reference" required />
              </label>
              <label className="field">
                Access expires
                <input type="datetime-local" name="expires" required />
              </label>
              <button className="button primary">Record grant</button>
            </form>
            <div className="surface staff-card">
              <h2>Recorded grants</h2>
              {model.grants.length === 0 && <p>No grants recorded.</p>}
              {model.grants.map((g) => (
                <div className="staff-row row-actions" key={g.id}>
                  <div>
                    <strong>{g.patient}</strong>
                    <p>
                      {g.site} ·{' '}
                      {g.sections.length === sections.length && g.allVisits
                        ? 'Whole history'
                        : 'Limited sections or visits'}{' '}
                      · {g.revoked ? 'Revoked' : 'Expires ' + stamp(g.expires)}
                    </p>
                  </div>
                  {!g.revoked && (
                    <button className="button" onClick={() => save({ action: 'revokeGrant', id: g.id })}>
                      Revoke grant
                    </button>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
        {tab === 'audit' && (
          <div className="surface staff-card">
            <h2>Recent audit activity</h2>
            {model.events.map((e) => (
              <div key={e.id} className="staff-row">
                <strong>{e.action}</strong> · {e.outcome}
                <p>
                  {stamp(e.at)} · Actor {e.actor} · {e.subject}
                </p>
              </div>
            ))}
          </div>
        )}
      </fieldset>
    </section>
  );
}
