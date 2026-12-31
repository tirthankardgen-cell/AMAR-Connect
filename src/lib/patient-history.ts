import { finite, imageUrl, record, text, timestamp, type Patient, type Reading, type Transcript } from './model.ts';
import type { PatientImage } from './patient-images.ts';

export const recordSections = {
  information: 'Patient profile', overview: 'Latest readings', history: 'Visit history', transcripts: 'Transcripts',
};
export function recordTitle(section?: string) {
  return section && Object.hasOwn(recordSections, section)
    ? recordSections[section as keyof typeof recordSections] : recordSections.information;
}

export const careLabels: Record<string, string> = {
  checkup: 'Checkup', recommended: 'Recommended', not_recommended: 'Not recommended',
  ai_suggestion: 'AI suggestion', treatment_done: 'Treatment performed', treatment_not_done: 'Treatment not performed',
  note: 'Clinical note', summary: 'Encounter summary',
};
export type CareEvent = { id: string; patientId: string; sessionId: string | null; at: number | null;
  category: string; text: string; author: string | null; operator?: string | null; model: string | null; version: string | null;
  review: string | null; sources: string[]; language: string | null; quality: string | null;
  deviceId: string | null; receivedAt: number | null; uploadedAt: number | null };
export type RecordImage = { url: string; label: string; at: number | null; operator?: string | null };
export type Session = { id: string; patientId: string; startedAt: number | null; endedAt: number | null;
  deviceId: string | null; mode: string | null; images: RecordImage[] };
export function normalizeCare(patientId: string, id: string, raw: unknown): CareEvent | null {
  const item = record(raw), content = text(item.text);
  if (!content || (item.patient_id && item.patient_id !== patientId)) return null;
  return { id, patientId, at: timestamp(item.captured_at), sessionId: text(item.monitoring_session_id),
    category: text(item.category) ?? 'note', text: content, author: text(item.recorded_by), operator: text(item.operator) ?? text(item.operator_name), model: text(item.model),
    version: text(item.model_version), review: text(item.review_status), language: text(item.language),
    quality: text(item.quality), deviceId: text(item.device_id), receivedAt: timestamp(item.received_at),
    uploadedAt: timestamp(item.uploaded_at), sources: Array.isArray(item.source_refs) ? item.source_refs.flatMap(v => text(v) ?? []) : [] };
}
export function normalizeSession(patientId: string, id: string, raw: unknown): Session | null {
  const item = record(raw);
  if ((item.patient_id && item.patient_id !== patientId) || (item.monitoring_session_id && item.monitoring_session_id !== id)) return null;
  const images = (Array.isArray(item.image_references) ? item.image_references : []).flatMap(v => {
    const ref = record(v), url = imageUrl(ref.url);
    return url ? [{ url, label: text(ref.caption) ?? text(ref.kind) ?? 'Visit image', at: timestamp(ref.captured_at), operator: text(ref.operator) }] : [];
  });
  return { id, patientId, startedAt: timestamp(item.started_at), endedAt: timestamp(item.ended_at),
    deviceId: text(item.device_id), mode: text(item.recording_mode), images };
}

export type Visit = { id: string | null; session?: Session; at: number | null; readings: Reading[]; care: CareEvent[]; transcripts: Transcript[]; images: RecordImage[] };
export const visitTime = (visit: Visit) => visit.session?.startedAt ?? visit.at;
export const visitTitle = (visit: Visit) => visit.id ? dateLabel(visitTime(visit)) : 'Session unrecorded';
export const hasTranscriptText = (visit: Visit) => visit.transcripts.some(t => t.fullText || t.segments.length);
export const missingTranscript = 'No transcript is available for this visit.';
export type ProfileChange = { id: string; at: number | null; operator: string | null; fields: string[] };
export function normalizeProfileChange(patientId: string, id: string, raw: unknown): ProfileChange | null {
  const d = record(raw);
  if (d.patient_id !== patientId || !Array.isArray(d.fields)) return null;
  return {id, at: timestamp(d.edited_at), operator: text(d.operator), fields: d.fields.filter((v): v is string => typeof v === 'string')};
}
export type PatientReport = { patient: Patient; visits: Visit[]; preview: boolean; profileChanges?: ProfileChange[]; pastPortraits?: RecordImage[] };
export type ReportScope = 'latest' | 'full';
export function reportForScope(report: PatientReport, scope: ReportScope): PatientReport {
  if (scope === 'full') return report;
  return { ...report, visits: report.visits.slice(0, 1), profileChanges: [], pastPortraits: [] };
}
export function buildVisits(patientId: string, sessions: Session[], history: Reading[], latest: Reading | null, transcripts: Transcript[], care: CareEvent[], images: PatientImage[] = []): Visit[] {
  const groups = new Map<string | null, Visit>();
  function group(id: string | null, at: number | null) {
    const visit = groups.get(id) ?? { id, at, readings: [], care: [], transcripts: [], images: [] };
    if (at !== null && (visit.at === null || at > visit.at)) visit.at = at;
    groups.set(id, visit);
    return visit as Visit;
  }
  sessions.filter(s => s.patientId === patientId).forEach(s => {
    const visit = group(s.id, s.startedAt);
    visit.session = s;
    visit.images.push(...s.images);
  });
  for (const image of images) {
    if (image.patientId === patientId && image.kind !== 'portrait') group(image.sessionId, image.at).images.push(image);
  }
  care.filter(e => e.patientId === patientId).forEach(e => group(e.sessionId, e.at).care.push(e));
  transcripts.filter(t => t.patientId === patientId).forEach(t => group(t.sessionId, t.startedAt).transcripts.push(t));
  const readings = history.filter(r => r.patientId === patientId);
  if (latest?.patientId === patientId && !readings.some(r => latest.submissionId
    ? (r.submissionId ?? r.id) === latest.submissionId
    : r.id === latest.id || (latest.capturedAt !== null && r.capturedAt === latest.capturedAt && r.sessionId === latest.sessionId &&
        r.deviceId === latest.deviceId && r.sequence === latest.sequence && JSON.stringify(r.sensors) === JSON.stringify(latest.sensors) &&
        JSON.stringify(r.waveforms) === JSON.stringify(latest.waveforms)))) readings.push(latest);
  for (const r of readings) {
    const g = group(r.sessionId, r.capturedAt), id = r.submissionId ?? r.id;
    if (r.tab?.text && ['input', 'note'].includes(r.tab.kind) && !g.care.some(c => c.id === id)) {
      const note = normalizeCare(patientId, id, { text: r.tab.text, captured_at: r.capturedAt,
        monitoring_session_id: r.sessionId, device_id: r.deviceId, operator: r.operator, received_at: r.receivedAt, uploaded_at: r.uploadedAt });
      if (note) g.care.push(note);
    }
    if (!r.tab || hasMeasurements(r) || r.tab.kind === 'temperature') g.readings.push(r);
  }
  for (const g of groups.values()) {
    g.readings.sort((a,b) => (b.capturedAt ?? -Infinity) - (a.capturedAt ?? -Infinity) || a.id.localeCompare(b.id));
    g.care.sort((a,b) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.id.localeCompare(b.id));
    g.transcripts.sort((a,b) => (a.startedAt ?? Infinity) - (b.startedAt ?? Infinity) || a.id.localeCompare(b.id));
  }
  return [...groups.values()].sort((a,b) => (b.at ?? -Infinity) - (a.at ?? -Infinity) || (a.id ?? '').localeCompare(b.id ?? ''));
}

export function hasMeasurements(r: Reading | null) {
  if (!r) return false;
  return Object.entries(r.sensors).some(([name, state]) => name !== 'scale' && state &&
    Object.entries(state.values).some(([k, v]) => finite(v) !== null && !['device_ms','quality_percent','missing_frames','sample_count','fifo_overflows'].includes(k))) ||
    Object.values(r.waveforms).some(w => w && !w.clear && w.values.some(Number.isFinite));
}
const sensorNames: Record<string, string> = { pulse: 'Optical pulse', ecg: 'ECG', mlx: 'Body temperature sensor',
  dht: 'Room environment', bmp: 'Barometric sensor', weight: 'Weight', height: 'Height', gps: 'GPS',
  pressure: 'Pressure sensor', battery: 'Battery', scale: 'Station metadata' };
const fieldNames: Record<string, string> = { spo2_percent: 'Estimated SpO₂', candidate_bpm: 'Candidate ECG rate · unreliable',
  object_c: 'Body temperature', ambient_c: 'Ambient temperature', temperature_c: 'Temperature',
  humidity_percent: 'Relative humidity', pressure_hpa: 'Air pressure', voltage_v: 'Voltage', quality_percent: 'Signal quality',
  weight: 'Weight', height: 'Height', raw: 'Raw pressure counts', missing_frames: 'Missing ECG frames', device_ms: 'Station clock' };
export const humanize = (s: string) => s.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
export const sensorLabel = (s: string) => sensorNames[s] ?? humanize(s);
const defaultUnits: Record<string, string> = { heart_rate_bpm: 'bpm', candidate_bpm: 'bpm', weight: 'kg', height: 'mm',
  raw: 'counts', device_ms: 'ms', voltage_v: 'V', pressure_hpa: 'hPa', sample_rate_hz: 'Hz', battery_v: 'V' };
// Body temperature is stored in Celsius; operators read it in Fahrenheit.
export const fahrenheit = (celsius: number) => celsius * 9 / 5 + 32;
export type MeasurementRow = { sensor: string; label: string; value: string; unit: string; status: string; sourceTime: string };
export type DerivedVitals = { weightKg: number | null; heightM: number | null; bmi: number | null; bmiCategory: string | null; bsaM2: number | null };
export type DerivedVitalRow = { key: string; label: string; value: string; unit: string; note: string };
const unitKey = (unit: string | undefined, fallback: string) => (unit ?? fallback).trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, '');
function kilograms(value: number | null, unit: string | undefined): number | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  const u = unitKey(unit, 'kg');
  const factor = ['kg', 'kgs', 'kilogram', 'kilograms'].includes(u) ? 1
    : ['g', 'gram', 'grams'].includes(u) ? 0.001
    : ['lb', 'lbs', 'pound', 'pounds', 'lbm'].includes(u) ? 0.45359237
    : ['oz', 'ounce', 'ounces'].includes(u) ? 0.028349523125 : null;
  if (factor === null) return null;
  const kg = value * factor;
  return kg > 0.2 && kg <= 500 ? kg : null;
}
function metres(value: number | null, unit: string | undefined): number | null {
  if (value === null || !Number.isFinite(value) || value <= 0) return null;
  const u = unitKey(unit, 'mm');
  const factor = ['mm', 'millimeter', 'millimeters', 'millimetre', 'millimetres'].includes(u) ? 0.001
    : ['cm', 'centimeter', 'centimeters', 'centimetre', 'centimetres'].includes(u) ? 0.01
    : ['m', 'meter', 'meters', 'metre', 'metres'].includes(u) ? 1
    : ['in', 'inch', 'inches'].includes(u) ? 0.0254
    : ['ft', 'foot', 'feet'].includes(u) ? 0.3048 : null;
  if (factor === null) return null;
  const height = value * factor;
  return height > 0.2 && height <= 2.5 ? height : null;
}
function adultBmiCategory(bmi: number, age: number | null): string | null {
  if (age === null || age < 18) return null;
  if (bmi < 18.5) return 'Underweight';
  if (bmi < 25) return 'Normal weight';
  if (bmi < 30) return 'Overweight';
  if (bmi < 35) return 'Obesity class I';
  if (bmi < 40) return 'Obesity class II';
  return 'Obesity class III';
}
// Derived values are computed only from height/weight in the same capture; no stored measurement is changed.
export function deriveVitals(r: Reading, age: number | null): DerivedVitals {
  const weightKg = kilograms(finite(r.sensors.weight?.values.weight), r.units?.weight ?? 'kg');
  const heightM = metres(finite(r.sensors.height?.values.height), r.units?.height ?? 'mm');
  const bmi = weightKg !== null && heightM !== null ? weightKg / (heightM * heightM) : null;
  const bsaM2 = weightKg !== null && heightM !== null ? Math.sqrt((heightM * 100 * weightKg) / 3600) : null;
  return {
    weightKg, heightM,
    bmi: bmi !== null && Number.isFinite(bmi) ? bmi : null,
    bmiCategory: bmi !== null && Number.isFinite(bmi) ? adultBmiCategory(bmi, age) : null,
    bsaM2: bsaM2 !== null && Number.isFinite(bsaM2) ? bsaM2 : null,
  };
}
export function derivedVitalRows(r: Reading, age: number | null): DerivedVitalRow[] {
  const derived = deriveVitals(r, age), rows: DerivedVitalRow[] = [];
  if (derived.bmi !== null) rows.push({
    key: 'bmi', label: 'Body mass index (derived)', value: derived.bmi.toFixed(1), unit: 'kg/m²',
    note: derived.bmiCategory ? 'WHO adult reference: ' + derived.bmiCategory
      : age === null ? 'Adult category needs recorded age' : age < 18 ? 'Adult category not applied under 18'
      : 'Reference classification unavailable',
  });
  if (derived.bsaM2 !== null) rows.push({
    key: 'bsa', label: 'Body surface area (Mosteller, derived)', value: derived.bsaM2.toFixed(2), unit: 'm²',
    note: 'Mosteller estimate',
  });
  return rows;
}
export function measurementRows(r: Reading): MeasurementRow[] {
  return Object.entries(r.sensors).flatMap(([name, state]) => {
    if (!state) return [];
    const sourceTime = [state.capturedAt != null ? dateLabel(state.capturedAt) : '', state.ageSeconds != null ? state.ageSeconds + ' s old at capture' : ''].filter(Boolean).join(' · ');
    const entries = Object.entries(state.values);
    if (!entries.length) return [{ sensor: sensorLabel(name), label: 'Measurement', value: 'Unavailable', unit: '', status: state.status, sourceTime }];
    return entries.map(([key, v]) => {
      const rawUnit = r.units?.[key] ?? defaultUnits[key] ?? (key.endsWith('_c') ? '°C' : key.endsWith('_percent') ? '%' : '');
      const unit = key === 'object_c' ? '°F' : rawUnit === 'degC' ? '°C' : rawUnit.replace(' (unreliable)', '');
      const label = key === 'heart_rate_bpm' ? (name === 'pulse' ? 'Optical heart rate' : 'ECG-derived heart rate') : fieldNames[key] ?? humanize(key);
      const value = key === 'object_c' ? (finite(v) === null ? 'Unavailable' : fahrenheit(finite(v)!).toFixed(1)) : v === null ? 'Unavailable' : String(v);
      return { sensor: sensorLabel(name), label, value, unit, status: state.status, sourceTime };
    });
  });
}
const indiaTime = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric', month: 'short',
  day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export const dateLabel = (at: number | null | undefined) => at == null || !Number.isFinite(new Date(at).getTime())
  ? 'Time unavailable' : indiaTime.format(at) + ' IST';
export function captureLocation(reading: Reading) {
  const gps = reading.sensors.gps;
  if (!gps) return 'Not recorded';
  if (gps.status !== 'fix') return gps.status === 'no_fix' ? 'No GPS fix' : 'GPS fix unavailable';
  const latitude = finite(gps.values.latitude), longitude = finite(gps.values.longitude);
  if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return 'GPS fix unavailable';
  if ((gps.ageSeconds !== null && gps.ageSeconds > 3) ||
      (gps.capturedAt != null && reading.capturedAt !== null && Math.abs(reading.capturedAt - gps.capturedAt) > 3000))
    return 'No fresh GPS fix at capture';
  const coordinates = Math.abs(latitude).toFixed(6) + '° ' + (latitude < 0 ? 'S' : 'N') + ', ' +
    Math.abs(longitude).toFixed(6) + '° ' + (longitude < 0 ? 'W' : 'E');
  return coordinates + (gps.capturedAt != null ? ' · Fix ' + dateLabel(gps.capturedAt) : '');
}
export function offsetLabel(ms: number | null) {
  if (ms === null) return 'Time unrecorded';
  const seconds = Math.floor(ms / 1000);
  return String(Math.floor(seconds / 60)) + ':' + String(seconds % 60).padStart(2, '0') + '.' + String(Math.floor(ms % 1000)).padStart(3, '0');
}
export const careTitle = (e: CareEvent) => careLabels[e.category] ?? humanize(e.category);
export const operatorLabel = (name: string | null | undefined) => name ? 'Operator · ' + name : 'Operator not recorded';
export const careMetadata = (e: CareEvent) => [
  operatorLabel(e.operator), e.author && 'Recorded by ' + e.author, e.model && 'Model ' + e.model, e.version, e.language,
  e.review || (e.category === 'ai_suggestion' ? 'Review status unrecorded' : null), e.quality,
  e.sources.length > 0 && 'Sources · ' + e.sources.join(', '),
].filter(Boolean).join(' · ');
export const profileFields = (p: Patient) => [
  ['Patient ID', p.displayId ?? p.id], ...(p.displayId && p.displayId !== p.id ? [['Record ID', p.id]] : []),
  ['Age', p.age === null ? 'Not recorded' : p.age + ' years'], ['Sex', p.sex],
  ['Mobile number', p.mobile ?? 'Not recorded'], ['Registered', dateLabel(p.registeredAt)],
  ['Registered by', p.createdBy ?? 'Operator not recorded'],
  ...(p.editedBy ? [['Last edited by', p.editedBy + ' · ' + dateLabel(p.editedAt)]] : []),
  ...(p.photoOperator ? [['Photo uploaded by', p.photoOperator]] : []),
  ...[['Clinician',p.clinician], ['Ward',p.ward], ['Bed',p.bed], ['Other contact',p.contact], ['Device',p.deviceId], ['Profile notes',p.notes]]
    .flatMap(([label,value]) => value ? [[label!, value]] : []),
];
