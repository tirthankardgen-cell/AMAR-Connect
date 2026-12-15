'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Activity, AudioLines, CalendarDays, ChevronDown, ClipboardList, Download, FileImage, HeartPulse, LoaderCircle, MapPin, Pencil, UserRound } from 'lucide-react';
import { staffRequest } from '@/lib/staff-client';
import { useRecord } from '@/lib/use-patients';
import { finite, initials, monitoringState, sensorFresh, type Patient, type Reading, type SensorName, type Transcript } from '@/lib/model';
import { captureLocation, careMetadata, careTitle, dateLabel, fahrenheit, hasMeasurements, humanize, measurementRows, offsetLabel, operatorLabel, profileFields, type CareEvent, type PatientReport, type RecordImage, type Visit } from '@/lib/patient-history';
import { traceGeometry, traceSvg, type TraceKind } from '@/lib/trace';
import { useCaptureClock } from './workspace-provider';
import { DataMessage, LoadingPanel, StatusPill } from './ui';
import { usePatientNavigation } from './patient-navigation';
import { PatientActions } from './patient-admin';

function RecordPhoto({ image, portrait = false }: { image: RecordImage; portrait?: boolean }) {
  const [failed, setFailed] = useState(false);
  return <figure className={portrait ? 'portrait' : 'visit-image'}>
    <a href={image.url} target="_blank" rel="noreferrer">{failed ? <span>Open image reference</span> :
      <Image unoptimized src={image.url} width={portrait ? 96 : 420} height={portrait ? 96 : 260} alt={image.label} onError={() => setFailed(true)}/>}</a>
    {!portrait && <figcaption>{image.label}{image.at !== null && ' · ' + dateLabel(image.at)}<small>{operatorLabel(image.operator)}</small></figcaption>}
  </figure>;
}
function ReportDownload({ report, ready, reason }: { report: PatientReport; ready: boolean; reason: string }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function download() {
    if (busy || !ready) return;
    setBusy(true); setError('');
    try {
      const { downloadReport } = await import('@/lib/patient-pdf');
      const authorized = report.preview ? report : await staffRequest<PatientReport>('/api/staff/patients/' + encodeURIComponent(report.patient.id), {}, 'POST');
      await downloadReport(authorized);
    } catch { setError('Could not prepare the PDF. Please try again.'); }
    finally { setBusy(false); }
  }
  return <div className="export-control"><button className="button primary" disabled={!ready || busy} onClick={() => void download()}>
    {busy ? <LoaderCircle className="animate-spin" size={16}/> : <Download size={16}/>} {busy ? 'Preparing PDF…' : 'Download full PDF'}</button>
    {(!ready || error) && <small role="status">{error || reason}</small>}</div>;
}
function PatientHeader({ patient, children }: { patient: Patient; children: React.ReactNode }) {
  return <header className="profile profile-top surface">
    {patient.photo ? <RecordPhoto key={patient.photo} portrait image={{ url: patient.photo, label: patient.name, at: null }}/> : <span className="avatar profile-avatar">{initials(patient.name)}</span>}
    <div><span className="record-label">Patient record</span><h1>{patient.name}</h1><span className="record-id">{patient.displayId ?? patient.id}</span></div>{children}
  </header>;
}
function PatientProfile({ patient }: { patient: Patient }) {

  return <section className="record-section"><div className="section-heading"><h2><UserRound size={21}/>Patient profile</h2>
    </div><dl className="surface facts">{profileFields(patient).filter(([label]) => label !== 'Patient ID').map(([label,value]) => <div key={label} className={label === 'Profile notes' ? 'wide' : ''}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </section>;
}
function Trace({ reading, kind }: { reading: Reading; kind: TraceKind }) {
  const wave = reading.waveforms[kind], geometry = useMemo(() => traceGeometry(wave, kind), [wave, kind]);
  const svg = useMemo(() => geometry ? traceSvg(geometry, kind) : null, [geometry, kind]);
  const title = kind === 'ecg' ? 'ECG rhythm strip' : 'Optical pulse waveform';
  const status = wave?.status ?? reading.sensors[kind]?.status;
  return <figure className="trace"><div className="trace-heading"><strong><Activity size={16}/>{title}</strong><span>{wave?.unit ?? 'Unit unavailable'}</span></div>
    {geometry && svg ? <><div className="strip-layout"><div className="y-axis">{[...geometry.ticks].reverse().map(t => <span key={t}>{t}</span>)}</div>
      <div className="strip" role="img" aria-label={title + ', eight seconds ending at capture'} dangerouslySetInnerHTML={{ __html: svg }}/></div>
      <div className="time-axis">{['−8 s','−6 s','−4 s','−2 s','0 s'].map(t => <span key={t}>{t}</span>)}</div>
      <figcaption>Time relative to capture · Major grid 0.2 s × {geometry.step} {wave?.unit}{status && ' · ' + status}</figcaption></> :
      <p className="section-empty">{wave?.clear ? 'Trace cleared at capture.' : 'No waveform samples available.'} {status}</p>}
  </figure>;
}
function MeasurementTable({ reading }: { reading: Reading }) {
  const rows = measurementRows(reading);
  return rows.length ? <div className="measurement-table"><table><thead><tr><th>Source / field</th><th>Reading</th><th>Quality / source time</th></tr></thead>
      <tbody>{rows.map((row,i) => <tr key={i}><td>{row.label}<small>{row.sensor}</small></td><td>{row.value} {row.unit}</td><td>{row.status}<small>{row.sourceTime}</small></td></tr>)}</tbody></table></div> : <p className="section-empty">No sensor values recorded.</p>;
}
function CaptureDetails({ reading }: { reading: Reading }) {
  const [open, setOpen] = useState(false);
  return <details className="capture" onToggle={event => setOpen(event.currentTarget.open)}><summary><span><strong>{dateLabel(reading.capturedAt)}</strong><small>{operatorLabel(reading.operator)} · {reading.submissionId ?? reading.id}</small></span><ChevronDown size={16}/></summary>
    {open && <><p className="metadata">{[reading.deviceId, reading.recordingMode, reading.radioSession && 'Radio session ' + reading.radioSession,
      reading.sequence != null && 'Sequence ' + reading.sequence, 'Gateway received ' + dateLabel(reading.receivedAt), 'Uploaded ' + dateLabel(reading.uploadedAt)].filter(Boolean).join(' · ')}</p>
    <p className="capture-location"><MapPin size={16}/><strong>Recorded GPS location</strong> {captureLocation(reading)}</p><MeasurementTable reading={reading}/>
    {(['ecg','pulse'] as const).filter(k => reading.waveforms[k]).map(k => <Trace key={k} reading={reading} kind={k}/>)}
    </>}
  </details>;
}
function CareEntry({ entry }: { entry: CareEvent }) {
  const ai = entry.category === 'ai_suggestion';
  return <article className={'care-entry' + (ai ? ' ai-entry' : '')}><div className="entry-heading"><strong>{careTitle(entry)}</strong><time>{dateLabel(entry.at)}</time></div>
    <p>{entry.text}</p><small>{careMetadata(entry)}</small><small className="event-id">Event {entry.id}{entry.deviceId && ' · ' + entry.deviceId}</small></article>;
}
function TranscriptEntry({ item }: { item: Transcript }) {
  return <article className="transcript"><div className="entry-heading"><strong>{item.language ?? 'Language unrecorded'}</strong><time>{dateLabel(item.startedAt)}</time></div>
    <div className="metadata">{[operatorLabel(item.operator), item.model, item.version, item.diarization, item.quality, item.review, item.endedAt && 'Ended ' + dateLabel(item.endedAt)].filter(Boolean).join(' · ')}</div>
    {item.fullText && <p>{item.fullText}</p>}{item.segments.map((s,i) => <div className="speech-line" key={i}><div><strong>{s.speakerId}</strong><small>{s.startMs === null ? 'Time unrecorded' : offsetLabel(s.startMs) + ' – ' + offsetLabel(s.endMs)}</small></div><p>{s.text}{s.quality && <small>{s.quality}</small>}</p></div>)}
    {!item.fullText && !item.segments.length && <p className="section-empty">No transcript text supplied.</p>}
    <small className="event-id">Transcript {item.id}{item.deviceId && ' · ' + item.deviceId}</small></article>;
}
function VisitHeading({ visit }: { visit: Visit }) {
  const session = visit.session;
  return <><header className="visit-header"><span className="visit-icon"><CalendarDays size={20}/></span><div>
    <h3>{visit.id ? dateLabel(session?.startedAt ?? visit.at) : 'Session unrecorded'}</h3><small>{visit.id ?? 'Records without a session identifier'}</small></div></header>
    {session && <p className="metadata">{[session.deviceId, session.mode, session.endedAt && 'Ended ' + dateLabel(session.endedAt)].filter(Boolean).join(' · ')}</p>}
  </>;
}
function transcriptGroupId(visit: Visit) {
  return visit.id === null ? 'unassigned-transcripts' : 'visit-transcripts-' + visit.id;
}
function VisitCard({ visit, transcriptsHref }: { visit: Visit; transcriptsHref: string }) {
  return <article className="visit surface"><VisitHeading visit={visit}/>
    {visit.care.length > 0 && <section className="visit-section"><h4><ClipboardList size={16}/>Checkup, recommendations & treatment</h4>{visit.care.map(e => <CareEntry key={e.id} entry={e}/>)}</section>}
    {visit.readings.length > 0 && <section className="visit-section"><h4><HeartPulse size={16}/>Measurement captures <span>{visit.readings.length}</span></h4>{visit.readings.map(r => <CaptureDetails key={r.id} reading={r}/>)}</section>}
    {visit.transcripts.length > 0 && <Link className="text-button visit-section" href={transcriptsHref + '#' + encodeURIComponent(transcriptGroupId(visit))}>
      <AudioLines size={16}/>View {visit.transcripts.length} {visit.transcripts.length === 1 ? 'transcript' : 'transcripts'}
    </Link>}
    {visit.images.length > 0 && <section className="visit-section"><h4><FileImage size={16}/>Prescription & injury images</h4><div className="image-grid">{visit.images.map((im,i) => <RecordPhoto key={im.url + i} image={im}/>)}</div></section>}
    {!visit.readings.length && !visit.care.length && !visit.transcripts.length && !visit.images.length && <p className="section-empty">No visit details supplied.</p>}
  </article>;
}
function LatestCapture({ r, historical, historyHref }: { r: Reading; historical: boolean; historyHref: string }) {
  const now = useCaptureClock(r.capturedAt, !historical && r.recordingMode !== 'submitted_snapshot');
  const state = monitoringState(r, now), frozen = historical || state === 'recorded';
  const cards: [string, string, string, string][] = [
    ['Optical heart rate','pulse','heart_rate_bpm','bpm'], ['Estimated SpO₂','pulse','spo2_percent','%'],
    ['Body temperature','mlx','object_c','°F'], ['ECG-derived heart rate','ecg','heart_rate_bpm','bpm'],
    ['Candidate ECG rate · unreliable','ecg','candidate_bpm','bpm'], ['Weight','weight','weight',r.units?.weight ?? 'kg'],
    ['Height','height','height',r.units?.height ?? 'mm'],
  ];
  return <div className="surface latest"><div className="capture-date"><span>{dateLabel(r.capturedAt)} · {operatorLabel(r.operator)}</span><StatusPill status={historical ? 'recorded' : state}/></div>
    <p className="capture-location"><MapPin size={16}/><strong>Recorded GPS location</strong> {captureLocation(r)}</p>
    <div className="metric-cards">{cards.filter(([,s,k]) => r.sensors[s] && (k !== 'candidate_bpm' || finite(r.sensors.ecg?.values[k]) !== null)).map(([label,s,k,unit]) => {
      const sensor = r.sensors[s]!, fresh = frozen || sensorFresh(r, s as SensorName, now);
      const sample = fresh ? finite(sensor.values[k]) : null;
      const value = sample !== null && k === 'object_c' ? Math.round(fahrenheit(sample) * 10) / 10 : sample;
      return <div key={k+s}><span>{label}</span><strong>{value ?? '—'} <em>{unit}</em></strong><small>{fresh ? sensor.status : 'No recent sample'}</small></div>;
    })}</div>
    {(frozen || sensorFresh(r, 'ecg', now)) && r.waveforms.ecg && <Trace reading={r} kind="ecg"/>}
    {!frozen && state !== 'monitoring' && <p className="section-empty">This live sample has expired. Its capture-time values are in visit history.</p>}
    {frozen && <details className="latest-fields" open={cards.some(([,s,k]) => finite(r.sensors[s]?.values[k]) !== null) ? undefined : true}><summary>All captured fields and signal quality</summary><MeasurementTable reading={r}/></details>}
    <Link className="text-button" href={historyHref}>View visit history</Link></div>;
}
export function PatientDetail({ patientId, edit = false }: { patientId: string; edit?: boolean }) {
  const source = useRecord(patientId);
  const { section, sectionHref } = usePatientNavigation();
  if (source.loading) return <LoadingPanel/>;
  if (source.error) return <DataMessage error={{kind:'unknown',message:source.error}}/>;
  if (!source.data) return <DataMessage missing/>;
  const { report, canExport } = source.data, { patient, visits, profileChanges = [] } = report;
  const newest = visits.flatMap(v=>v.readings).filter(hasMeasurements).sort((a,b)=>(b.capturedAt??0)-(a.capturedAt??0))[0];
  const speechVisits = visits.filter(v=>v.transcripts.length);
  return <>
    <PatientHeader patient={patient}>
      <PatientActions key={patient.id} patient={patient} edit={edit} />
      {canExport && <ReportDownload report={report} ready reason="" />}
    </PatientHeader>
    {section === 'information' && <PatientProfile patient={patient}/>}
    {section === 'overview' && <section className="record-section"><h2><HeartPulse size={21}/>Latest readings</h2>
      {newest ? <LatestCapture r={newest} historyHref={sectionHref('history')} historical={newest.recordingMode === 'submitted_snapshot' || newest.id !== 'latest'}/> :
        <p className="surface section-empty">No sensor measurements recorded.</p>}</section>}
    {section === 'history' && <section className="record-section"><div className="section-heading"><h2><ClipboardList size={21}/>Visit history</h2><span>{visits.length} {visits.length === 1 ? 'visit' : 'visits'}</span></div>
      {visits.map(v => <VisitCard key={JSON.stringify(v.id)} visit={v} transcriptsHref={sectionHref('transcripts')}/>)}
      {!visits.length && <p className="surface section-empty">No visits recorded yet.</p>}
      {profileChanges.length > 0 && <div className="record-section"><h3><Pencil size={18}/>Profile changes</h3>
        <div className="surface visit">{profileChanges.map(change => <article key={change.id} className="care-entry">
          <strong>{change.fields.map(humanize).join(', ')}</strong><p>{operatorLabel(change.operator)} · {dateLabel(change.at)}</p>
        </article>)}</div></div>}
      {!visits.some(v => v.images.length) && <div className="record-section"><h3><FileImage size={18}/>Prescription & injury images</h3><p className="surface section-empty">No visit images available.</p></div>}
    </section>}
    {section === 'transcripts' && <section className="record-section"><h2><AudioLines size={21}/>Transcription</h2>
      {speechVisits.map(v => <article className="visit surface" id={transcriptGroupId(v)} key={transcriptGroupId(v)}>
        <VisitHeading visit={v}/>{v.transcripts.map(t => <TranscriptEntry key={t.id} item={t}/>)}
      </article>)}
      {!speechVisits.length && <p className="surface section-empty">No transcript available.</p>}
    </section>}
  </>;
}
