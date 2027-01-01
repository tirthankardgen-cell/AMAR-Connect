'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, LayoutGrid, List, Pencil, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useDirectory } from '@/lib/use-patients';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { monitoringState, type Patient, type Reading } from '@/lib/model';
import { dateLabel, hasMeasurements } from '@/lib/patient-history';
import { patientVitals } from '@/lib/vital-signs';
import { useCaptureClock, useWorkspace } from './workspace-provider';
import { ReportDownload } from './patient-admin';
import { DataMessage, PatientAvatar, StatusPill } from './ui';

function DirectoryEntry({ patient, latest, grid }: { patient: Patient; latest: Reading | null; grid: boolean }) {
  const { href, preview } = useWorkspace(), ref = useRef<HTMLAnchorElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '220px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const measured = hasMeasurements(latest);
  const now = useCaptureClock(latest?.capturedAt, visible && !preview && latest?.recordingMode !== 'submitted_snapshot');
  const state = measured ? preview ? 'sample' : monitoringState(latest, now) : 'waiting';
  return <div className={grid ? 'patient-tile-wrap' : 'patient-row-wrap'}>
    <Link ref={ref} href={href('/patients/' + encodeURIComponent(patient.id))} prefetch={false} className={grid ? 'patient-tile' : 'patient-row'} aria-label={'Open ' + patient.name + ', ' + patient.id}>
      <div className="identity"><PatientAvatar name={patient.name} photo={patient.photo} size={42}/><div><strong>{patient.name}</strong><small>{patient.displayId ?? patient.id}</small></div></div>
      <span className="row-meta">{patient.age === null ? 'Age unrecorded' : patient.age + ' years'} · {patient.sex}{patient.deviceId ? ' · ' + patient.deviceId : ''}</span>
      <span className="row-time">{measured ? dateLabel(latest?.capturedAt) : 'No measurement'}</span>
      <StatusPill status={state}/>
    </Link>
    <div className="directory-actions">
      {!preview && <Link className="row-edit" href={href('/patients/' + encodeURIComponent(patient.id) + '?section=information&edit=1')} prefetch={false} aria-label={'Edit ' + patient.name + ', ' + patient.id} title="Edit patient details"><Pencil size={15}/></Link>}
      <ReportDownload patient={patient} compact/>
    </div>
  </div>;
}
function RecentResults({ reading, age }: { reading: Reading; age: number | null }) {
  // Live streams have a short expiry. Their live comparisons belong on the
  // patient screen, where a clock can clear each stale source independently.
  if (reading.recordingMode !== 'submitted_snapshot') return null;
  const { measured, calculated } = patientVitals(reading, age);
  const summary = [
    ...measured.filter(row => row.value !== 'Unavailable' && row.key !== 'ecg_candidate').slice(0, 2),
    ...calculated.slice(0, 2),
  ];
  return summary.length ? <div className="recent-results">
    {summary.map(row => <span key={row.key}>{row.label} <strong>{row.value} {row.unit}</strong></span>)}
  </div> : null;
}
export function RecentMeasurements() {
  const source = useDirectory();
  const rows = (source.data ?? []).filter(row => row.latest?.capturedAt != null)
    .sort((a,b) => b.latest!.capturedAt! - a.latest!.capturedAt!).slice(0, 5);
  return <section className="surface staff-card recent">
    <div className="section-heading"><h2>Recent measurements</h2>
      <Link className="text-button" href="/dashboard/patients">All patients <ArrowRight size={15}/></Link>
    </div>
    {source.error ? <DataMessage error={{ kind:'unknown', message: source.error }}/> :
      source.loading ? <DirectorySkeleton/> : !rows.length ? <p>No recent measurements to display.</p> :
      rows.map(({ patient, latest }) => <Link key={patient.id} className="staff-row row-actions"
        href={'/dashboard/patients/' + encodeURIComponent(patient.id) + '?section=overview'} prefetch={false}>
        <div className="identity"><PatientAvatar name={patient.name} photo={patient.photo} size={42}/>
          <div><strong>{patient.name}</strong><small>{patient.displayId ?? patient.id}</small></div>
        </div>
        {latest && <RecentResults reading={latest} age={patient.age}/>}
        <time>{dateLabel(latest?.capturedAt)}</time><ArrowRight size={16}/>
      </Link>)}
  </section>;
}

function DirectorySkeleton() {
  return <div className="patient-list" aria-hidden="true">
    {Array.from({ length: 8 }, (_, i) => <div className="patient-row skeleton-row" key={i}>
      <div className="identity"><span className="skeleton skeleton-avatar"/><div><span className="skeleton skeleton-line"/><span className="skeleton skeleton-line short"/></div></div>
      <span className="skeleton skeleton-line"/><span className="skeleton skeleton-line"/><span className="skeleton skeleton-pill"/>
    </div>)}
  </div>;
}
export function PatientDirectory() {
  const source = useDirectory(), { refresh } = useWorkspace();
  const rows = source.data ?? [];
  const summaries = new Map(rows.map(row => [row.patient.id, row.latest]));
  const [search, setSearch] = useState(''), [sex, setSex] = useState('all'), [age, setAge] = useState('all');
  const debouncedSearch = useDebouncedValue(search, 240);
  const [measurement, setMeasurement] = useState('all'), [sort, setSort] = useState('name'), [grid, setGrid] = useState(false);
  const candidates = rows.map(row => row.patient).filter(p => (p.name + ' ' + p.id + ' ' + (p.displayId ?? '') + ' ' + (p.deviceId ?? '')).toLowerCase().includes(debouncedSearch.trim().toLowerCase())
    && (sex === 'all' || p.sex === sex) && (age === 'all' || (p.age === null ? age === 'unknown'
      : (p.age < 18 ? '0–17' : p.age < 36 ? '18–35' : p.age < 60 ? '36–59' : '60+') === age)))
    .sort((a,b) => sort === 'newest' ? (b.registeredAt ?? 0) - (a.registeredAt ?? 0) || a.id.localeCompare(b.id) : a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const visible = candidates.filter(p => measurement === 'all' || hasMeasurements(summaries.get(p.id) ?? null) === (measurement === 'measured'));
  const filters = Boolean(search || debouncedSearch || age !== 'all' || sex !== 'all' || measurement !== 'all');
  function reset() { setSearch(''); setSex('all'); setAge('all'); setMeasurement('all'); }
  return <>
    <div className="page-heading directory-heading"><div><h1>Patient directory</h1>
      <p>Open a record to review visits, readings and transcripts.</p></div>
      {source.data && <span className="directory-total">{rows.length} {rows.length === 1 ? 'patient' : 'patients'}</span>}</div>
    <section className="surface directory" aria-label="Patient records">
      <div className="directory-tools"><div className="searchbox"><Search size={18}/><input type="search" aria-label="Search by patient name, ID or device" placeholder="Search by patient name, ID or device" value={search} onChange={e => setSearch(e.target.value)}/></div>
        <select className="select" aria-label="Sort patients" value={sort} onChange={e => setSort(e.target.value)}><option value="name">Name A–Z</option><option value="newest">Recently registered</option></select>
        <div className="view-switch"><button aria-label="List view" aria-pressed={!grid} onClick={() => setGrid(false)}><List size={16}/></button><button aria-label="Grid view" aria-pressed={grid} onClick={() => setGrid(true)}><LayoutGrid size={16}/></button></div>
        <button className="icon-button" aria-label="Refresh patient records" onClick={refresh}><RefreshCw size={16}/></button></div>
      <div className="directory-filters"><SlidersHorizontal size={15}/>
        <label>Age<select value={age} onChange={e => setAge(e.target.value)}><option value="all">All ages</option>{['0–17','18–35','36–59','60+','unknown'].map(a => <option key={a} value={a}>{a === 'unknown' ? 'Not entered' : a}</option>)}</select></label>
        <label>Sex<select value={sex} onChange={e => setSex(e.target.value)}><option value="all">All</option>{['Female','Male','Other','Prefer not to say','Not entered'].map(s => <option key={s}>{s}</option>)}</select></label>
        <label>Measurements<select value={measurement} onChange={e => setMeasurement(e.target.value)}><option value="all">All patients</option><option value="measured">Measured</option><option value="unmeasured">Not measured</option></select></label>
        {filters && <button className="text-button" onClick={reset}><X size={13}/>Clear filters</button>}</div>
      {source.error ? <DataMessage error={{kind:'unknown',message:source.error}}/> :
        source.loading ? <DirectorySkeleton/> : !rows.length ? <DataMessage empty/> :
        !visible.length ? <div className="empty"><h2>No matching patients</h2><button className="button" onClick={reset}>Clear filters</button></div> : <>
          {!grid && <div className="list-heading" aria-hidden="true"><span>Patient & ID</span><span>Age & sex</span><span>Last measurement</span><span>Status</span><span>Actions</span></div>}
          <div className={grid ? 'patient-grid' : 'patient-list'}>{visible.map(p => <DirectoryEntry key={p.id} patient={p} latest={summaries.get(p.id) ?? null} grid={grid}/>)}</div>
          <div className="directory-count">Showing {visible.length} of {rows.length} patients</div></>}
    </section>
  </>;
}
