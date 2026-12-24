'use client';
import { useState, type FormEvent } from 'react';
import { dateLabel } from '@/lib/patient-history';
import { useRouter, useSearchParams } from 'next/navigation';
import { Copy, RefreshCw, UserPlus, UsersRound, Building2, ShieldCheck, ScrollText } from 'lucide-react';
import { membership, staffTitle, staffTitles, sections, type StaffTitle, type Staff } from '@/lib/staff';
import { staffRequest, friendly } from '@/lib/staff-client';
import type { adminOverview } from '@/server/administration';
type Overview = Awaited<ReturnType<typeof adminOverview>>;
const labels = {
  staff: 'Team',
  sites: 'Sites & devices',
  grants: 'Patient access',
  audit: 'Activity log',
};
const icons = { staff: UsersRound, sites: Building2, grants: ShieldCheck, audit: ScrollText };
type Tab = keyof typeof labels;
const sectionNames = { profile: 'Patient profile', readings: 'Measurements', care: 'Care notes', transcripts: 'Transcripts', images: 'Images' };
function data(form: HTMLFormElement) {
  return Object.fromEntries(new FormData(form)) as Record<string, string>;
}
function RoleSelect({ value, change }: { value: StaffTitle; change: (v: StaffTitle) => void }) {
  return (
    <label className="field">
      Role
      <select value={value} onChange={(e) => change(e.target.value as StaffTitle)}>
        {Object.entries(staffTitles).map(([r, label]) => (
          <option key={r} value={r}>
            {label}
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
  const [role, setRole] = useState(staffTitle(member)),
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
          ...membership(role),
          status,
          sites: f.getAll('sites'),
          verification: f.get('verification'),
        });
      }}
    >
      <p>{member.email}</p>
      {member.role === 'doctor' && !member.byRequest && (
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
          <option value="pending">Awaiting approval</option>
          <option value="active">Active</option>
          <option value="disabled">Disabled</option>
        </select>
      </label>
      {membership(role).role === 'doctor' && status === 'active' && !(member.byRequest && member.role === 'doctor') && (
        <label className="field">
          Clinician verification reference
          <input name="verification" required maxLength={160} />
        </label>
      )}
      <button className="button primary">Save changes</button>
    </form>
  );
}
export function StaffAdmin({ initial, actor }: { initial: Overview; actor: string }) {
  const [model, setModel] = useState(initial),
    [inviteOpen, setInviteOpen] = useState(false);
  const [role, setRole] = useState<StaffTitle>('doctor'),
    [link, setLink] = useState(''),
    [error, setError] = useState(''),
    [note, setNote] = useState(''),
    [busy, setBusy] = useState(false);
  const query = useSearchParams();
  const router = useRouter();
  const selected = query.get('tab');
  const tab: Tab = selected === 'sites' || selected === 'grants' || selected === 'audit' ? selected : 'staff';
  const requests = model.members.filter(m => m.byRequest && m.status === 'pending');
  async function refresh() {
    setBusy(true);
    setNote('');
    setError('');
    try {
      const updated = await staffRequest<Overview>('/api/staff/admin');
      setModel(updated);
      if (!site) setSite(updated.sites[0]?.id ?? '');
      setNote('Team updated.');
    } catch (error) { setError(friendly(error)); }
    finally { setBusy(false); }
  }
  const [site, setSite] = useState(initial.sites[0]?.id ?? '');
  function setTab(next: Tab) {
    const url = new URL(location.href);
    url.searchParams.set('tab', next);
    url.searchParams.delete('patient');
    router.push(url.pathname + url.search, { scroll: false });
    setInviteOpen(false);
    setNote('');
    setError('');
  }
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
      try {
        const updated = await staffRequest<Overview>('/api/staff/admin');
        setModel(updated);
        if (!site) setSite(updated.sites[0]?.id ?? '');
      } catch {
        setError('Saved, but the list could not refresh. Keep any invitation link and reload the page.');
        return true;
      }
      setNote(
        result.invite
          ? 'Invitation created. Share the link privately with the invited person.'
          : input.action === 'reviewRequest' ? (input.decision === 'approve' ? 'Access approved.' : 'Request declined.') : 'Changes saved.',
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
    await save({ action: 'invite', email: f.get('email'), sites: f.getAll('sites'),
      ...membership(role) });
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
          <h1>Team & access</h1>
          <p>{model.members.length} team {model.members.length === 1 ? 'member' : 'members'} · {model.sites.length} {model.sites.length === 1 ? 'site' : 'sites'} · {model.members.filter(m => m.status === 'pending').length} awaiting review</p>
        </div>
        <button className="button" onClick={refresh} disabled={busy}>
          <RefreshCw size={16}/> Refresh
        </button>
      </div>
      <nav aria-label="Administration" className="staff-tabs">
        {(Object.keys(labels) as Tab[]).map(k => {
          const Icon = icons[k];
          return <button key={k} aria-pressed={tab === k} disabled={busy}
            onClick={() => { if (k !== tab) setTab(k); }}>
            <Icon size={16}/>{labels[k]}
          </button>;
        })}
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
            <section className="surface staff-card access-requests">
              <h2>Access requests <span>{requests.length}</span></h2>
              {!requests.length && <p>New team members can sign in and request access. There are no requests waiting for review.</p>}
              {requests.map(member => {
                const review = { action: 'reviewRequest', uid: member.uid, revision: member.revision };
                return <form className="staff-row request-row" key={member.uid + '-' + member.revision}
                  onSubmit={async e => {
                    e.preventDefault();
                    await save({ ...review, decision: 'approve', ...data(e.currentTarget) });
                  }}>
                  <div><strong>{member.name}</strong><p>{member.email}</p>
                    <span className="status-pill recorded">{staffTitles[staffTitle(member)]}</span>
                  </div>
                  {model.sites.length ? <label className="field">Clinic or camp
                    <select name="site" required defaultValue={member.sites[0] || (model.sites.length === 1 ? model.sites[0].id : '')}>
                      <option value="" disabled>Choose a site</option>{options}
                    </select>
                  </label> : <label className="field">First clinic or camp
                    <input name="siteName" maxLength={120} required placeholder="Site name"/>
                  </label>}
                  <div className="form-actions">
                    <button type="button" className="button" onClick={() => save({ ...review, decision: 'decline' })}>Decline</button>
                    <button className="button primary">Approve</button>
                  </div>
                </form>;
              })}
            </section>
            {inviteOpen && (
              <form className="surface staff-card staff-fields invite-form" onSubmit={invite}>
                <h2>Detailed invitation</h2>
                <div className="invite-fields">
                  <RoleSelect value={role} change={setRole} />
                  <label className="field">Work email
                    <input required type="email" name="email" autoComplete="off" maxLength={254} />
                  </label>
                </div>
                <Sites sites={model.sites} />
                {!model.sites.length && role !== 'super_admin' && (
                  <button type="button" className="text-button" onClick={() => setTab('sites')}>
                    Register a site first
                  </button>
                )}
                <p className="muted">{role === 'super_admin' ? 'Administrators manage all staff, sites and access.'
                  : role === 'device_operator' ? 'Centre users can manage patient intake and images at assigned sites.'
                  : 'Doctors and clinical experts can review patient records after administrator approval.'}</p>
                <div className="form-actions">
                  <button type="button" className="button" onClick={() => setInviteOpen(false)}>Cancel</button>
                  <button className="button primary" disabled={!model.sites.length && role !== 'super_admin'}>
                    {busy ? 'Creating…' : 'Create invite link'}
                  </button>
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
              <h2>Team members</h2>
              {model.members.filter(m => !requests.includes(m)).sort((a,b) => Number(b.status === 'pending') - Number(a.status === 'pending')).map((m) => (
                <details className="staff-row" key={m.uid + '-' + m.revision}>
                  <summary>
                    <strong>{m.name}</strong> <small>{m.email}</small>{' '}
                    <span>
                      {staffTitles[staffTitle(m)]} · {{active: 'Active', pending: 'Awaiting approval', disabled: 'Disabled'}[m.status]}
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
              <div className="section-heading">
                <h2>Invitations</h2>
                {!inviteOpen && <button className="text-button" onClick={() => {
                  setRole('doctor'); setError(''); setNote(''); setInviteOpen(true); setLink('');
                  requestAnimationFrame(() => document.querySelector('.invite-form')?.scrollIntoView({ block: 'center' }));
                }}><UserPlus size={16}/>Detailed invitation</button>}
              </div>
              {!model.invitations.length && <p>No open invitations.</p>}
              {model.invitations.map((i) => (
                <div className="staff-row row-actions" key={i.email}>
                  <div>
                    <strong>{i.email}</strong>
                    <p>
                      {staffTitles[staffTitle(i)]} · Expires {dateLabel(i.expires)}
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
                <select required name="site" value={site} onChange={e => setSite(e.target.value)}>
                  {options}
                </select>
              </label>
              <label className="field">
                Assigned centre user
                <select key={site} name="assigned">
                  <option value="">Unassigned</option>
                  {model.members
                    .filter((m) => m.role === 'device_operator' && m.status === 'active' && m.sites.includes(site))
                    .map((m) => (
                      <option key={m.uid} value={m.uid}>
                        {m.name} · {m.email}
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
                    doctor: v.doctor === 'group' ? '' : v.doctor.slice('staff:'.length),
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
              <h2>Patient permissions</h2>
              <p>Approved clinicians can review registered patients. A grant sets the sections and visits they can see for one patient, and permits clinician PDF downloads for the complete record. Administrators always have full access.</p>
              <label className="field">
                Patient ID
                <input name="patient" required defaultValue={query.get("patient") ?? ""} />
              </label>
              <label className="field">
                Authorized clinic or camp
                <select name="site" required value={site} onChange={e => setSite(e.target.value)}>
                  {options}
                </select>
              </label>
              <label className="field">
                Clinician or group
                <select key={site} name="doctor" required defaultValue="">
                  <option value="" disabled>Choose a clinician or group</option>
                  <option value="group">All approved clinicians at this site</option>
                  {model.members
                    .filter((m) => m.role === 'doctor' && m.status === 'active' && m.sites.includes(site))
                    .map((m) => (
                      <option key={m.uid} value={'staff:' + m.uid}>
                        {m.name} · {m.email}
                      </option>
                    ))}
                </select>
              </label>
              <fieldset className="check-options">
                <legend>Authorized information (all selected by default)</legend>
                {sections.map((s) => (
                  <label key={s}>
                    <input type="checkbox" name="sections" value={s} defaultChecked /> {sectionNames[s]}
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
                      · {g.revoked ? 'Revoked' : 'Expires ' + dateLabel(g.expires)}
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
            <h2>Recent activity</h2>
            {model.events.map((e) => (
              <div key={e.id} className="staff-row">
                <strong>{e.action.replace(/[._]/g, ' ')}</strong> · {e.outcome}
                <p>
                  {dateLabel(e.at)} · Actor {e.actor} · {e.subject}
                </p>
              </div>
            ))}
          </div>
        )}
      </fieldset>
    </section>
  );
}
