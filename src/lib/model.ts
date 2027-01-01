export type SensorName = 'pulse' | 'ecg' | 'mlx' | 'dht' | 'bmp' | 'weight' | 'height' | 'bp' | 'blood_pressure' | 'pressure';
export type Values = Record<string, number | string | boolean | null>;
export type Sensor = { status: string; ageSeconds: number | null; capturedAt?: number | null; values: Values };
export type Waveform = { times: number[]; values: number[]; unit: string; clear: boolean; status?: string };
export type Patient = {
  id: string; displayId?: string; name: string; age: number | null; sex: string;
  registeredAt: number | null; deviceId: string | null; ward: string | null;
  createdBy?: string | null; editedBy?: string | null; editedAt?: number | null; photoOperator?: string | null;
  bed: string | null; clinician: string | null; contact: string | null; mobile?: string | null; photo?: string | null; notes: string | null;
};
export type StoredDerivedVitals = {
  schema_version?: number; formula_version?: number;
  bmi_kg_m2?: number | null; bsa_m2?: number | null;
  pulse_interval_ms?: number; pulse_pressure_mmhg?: number;
  mean_arterial_pressure_mmhg?: number; shock_index?: number;
  hrv_rmssd_ms?: number | null; hrv_sdnn_ms?: number | null; hrv_mean_rate_bpm?: number | null;
  hrv_source?: 'ecg' | 'pulse' | null; hrv_intervals?: number | null; hrv_window_seconds?: number | null;
  stress_score?: number | null; stress_category?: string | null;
};
export type Reading = {
  id: string; patientId: string; sessionId: string | null; deviceId: string | null;
  capturedAt: number | null; receivedAt: number | null; uploadedAt: number | null;
  sensors: Record<string, Sensor | undefined>;
  units?: Record<string, string>; submissionId?: string | null; sequence?: number | null;
  radioSession?: string | null; ecgEnabled?: boolean | null; tab?: { kind: string; text: string | null };
  waveforms: Partial<Record<'pulse' | 'ecg', Waveform>>;
  recordingMode?: string;
  operator?: string | null;
  derivedVitals?: StoredDerivedVitals;
};
export type Transcript = {
  id: string; patientId: string; sessionId: string | null; startedAt: number | null;
  language: string | null; model: string | null; endedAt?: number | null; deviceId?: string | null;
  quality?: string | null; review?: string | null; diarization?: string | null; version?: string | null;
  receivedAt?: number | null; uploadedAt?: number | null; fullText?: string | null;
  operator?: string | null;
  segments: { startMs: number | null; endMs: number | null; speakerId: string; text: string; quality?: string | null }[];
};
export type MonitoringState = 'monitoring' | 'recorded' | 'stale' | 'waiting' | 'unknown';

export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
export function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
export function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
export function timestamp(value: unknown): number | null {
  if (value instanceof Date) return finite(value.getTime());
  if (typeof value === 'string') return finite(Date.parse(value));
  if (typeof value === 'number') return finite(value);
  const item = record(value);
  if (typeof item.toMillis === 'function') {
    try { return finite(item.toMillis()); } catch { return null; }
  }
  const seconds = finite(item.seconds);
  const nanos = finite(item.nanoseconds) ?? 0;
  return seconds === null ? null : seconds * 1000 + nanos / 1e6;
}
export function normalizePatient(id: string, data: unknown): Patient {
  const item = record(data), profile = record(item.profile_details), edits = record(item.profile_edits);
  const age = finite(edits.age ?? item.age ?? profile.age);
  return {
    id, displayId: text(item.patient_code) ?? text(item.patient_id) ?? id, name: text(edits.name) ?? text(item.name) ?? 'Unnamed patient',
    age: age !== null && age >= 0 && age <= 130 ? age : null,
    sex: text(edits.sex ?? item.sex ?? profile.sex) ?? 'Not entered',
    registeredAt: timestamp(item.created_at), deviceId: text(item.device_id),
    createdBy: text(item.created_by), editedBy: text(edits.edited_by), editedAt: timestamp(edits.edited_at),
    ward: text(edits.ward ?? profile.ward ?? item.ward), bed: text(edits.bed ?? profile.bed ?? item.bed),
    clinician: text(edits.clinician ?? profile.clinician ?? profile.assigned_clinician),
    mobile: text(edits.mobile_number ?? item.mobile_number ?? profile.mobile_number),
    photo: imageUrl(profile.photo_url), contact: text(edits.contact ?? profile.contact ?? profile.contact_information), notes: text(edits.notes ?? profile.notes),
  };
}
export function normalizeReading(patientId: string, id: string, data: unknown): Reading | null {
  const item = record(data);
  if (text(item.patient_id) && item.patient_id !== patientId) return null;
  const sensors: Reading['sensors'] = {}, waves: Reading['waveforms'] = {};
  const rawSensors = record(item.sensors), module1 = record(item.module1), module3 = record(item.module3);
  const units = Object.fromEntries(Object.entries(record(item.units)).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  for (const [name, raw] of Object.entries({ ...rawSensors, ...module1 })) {
    const state = record(raw);
    if (!Object.keys(state).length) continue;
    const values = scalarValues(record(state.values)), age = finite(state.age_seconds);
    const unit = text(state.unit) ?? text(values.unit);
    if (unit && ['weight', 'height', 'bp', 'blood_pressure', 'pressure'].includes(name)) units[name] = unit;
    sensors[name] = { status: text(state.status) ?? 'Status unavailable', capturedAt: timestamp(state.captured_at),
      ageSeconds: age !== null && age >= 0 ? age : null, values };
  }
  const gaps = finite(module1.ecg_missing_frames);
  if (gaps !== null && sensors.ecg) sensors.ecg.values.missing_frames = gaps;
  for (const name of ['weight', 'height']) {
    const state = record(module3[name]);
    if (!Object.keys(state).length) continue;
    const { status, unit, observed_at, value, ...metadata } = state;
    sensors[name] = { status: text(status) ?? 'Status unavailable', ageSeconds: finite(metadata.age_seconds), capturedAt: timestamp(observed_at),
      values: { ...scalarValues(metadata), [name]: finite(value) } };
    units[name] = text(unit) ?? (name === 'weight' ? 'kg' : 'mm');
  }
  const scaleMeta = scalarValues(Object.fromEntries(Object.entries(module3).filter(([key]) => key !== 'weight' && key !== 'height')));
  if (Object.keys(scaleMeta).length) sensors.scale = { status: 'Station metadata', ageSeconds: null, values: scaleMeta };
  const rawWaves = record(item.waveforms);
  for (const name of ['pulse', 'ecg'] as const) {
    if (!(name in rawWaves)) continue;
    const raw = record(rawWaves[name]);
    const times = Array.isArray(raw.time_offset_ms) ? raw.time_offset_ms : [];
    const values = Array.isArray(raw.values) ? raw.values : [];
    const validLength = times.length === values.length;
    waves[name] = { times: validLength ? times.map(v => finite(v) ?? NaN) : [],
      values: validLength ? values.map(v => finite(v) ?? NaN) : [],
      unit: text(raw.unit) ?? (name === 'ecg' ? 'mV at ADC' : 'relative amplitude'),
      status: text(raw.status) ?? undefined, clear: raw.clear === true || (name === 'ecg' && item.ecg_enabled === false) };
  }
  const tab = record(item.module2);
  const stored = normalizeStoredDerived(record(item.derived_vitals));
  return { id, patientId, sessionId: text(item.monitoring_session_id), deviceId: text(item.device_id ?? item.sender_id),
    capturedAt: timestamp(item.captured_at ?? item.timestamp), receivedAt: timestamp(item.received_at),
    uploadedAt: timestamp(item.uploaded_at), sensors, units, sequence: finite(item.sequence), radioSession: text(item.session_id),
    ecgEnabled: typeof item.ecg_enabled === 'boolean' ? item.ecg_enabled : null, submissionId: text(item.reading_id),
    tab: text(tab.kind) ? { kind: String(tab.kind), text: text(record(tab.data).text) } : undefined,
    waveforms: waves, recordingMode: text(item.recording_mode) ?? undefined, operator: text(item.operator) ?? text(item.operator_name),
    ...(stored ? { derivedVitals: stored } : {}) };
}

function normalizeStoredDerived(raw: Record<string, unknown>): StoredDerivedVitals | null {
  const stored: StoredDerivedVitals = {};
  const numberIn = (key: keyof StoredDerivedVitals, min: number, max: number) => {
    const value = finite(raw[key]);
    if (value !== null && value >= min && value <= max) return value;
    return null;
  };
  const bmi = numberIn('bmi_kg_m2', 0.01, 500);
  if (bmi !== null) stored.bmi_kg_m2 = bmi;
  const bsa = numberIn('bsa_m2', 0.01, 10);
  if (bsa !== null) stored.bsa_m2 = bsa;
  const interval = numberIn('pulse_interval_ms', 200, 3000);
  if (interval !== null) stored.pulse_interval_ms = interval;
  const pp = numberIn('pulse_pressure_mmhg', 0.1, 400);
  if (pp !== null) stored.pulse_pressure_mmhg = pp;
  const map = numberIn('mean_arterial_pressure_mmhg', 0.1, 400);
  if (map !== null) stored.mean_arterial_pressure_mmhg = map;
  const ratio = numberIn('shock_index', 0.01, 30);
  if (ratio !== null) stored.shock_index = ratio;
  const rmssd = numberIn('hrv_rmssd_ms', 0, 1000);
  if (rmssd !== null) stored.hrv_rmssd_ms = rmssd;
  const sdnn = numberIn('hrv_sdnn_ms', 0, 1000);
  if (sdnn !== null) stored.hrv_sdnn_ms = sdnn;
  const meanRate = numberIn('hrv_mean_rate_bpm', 40, 220);
  if (meanRate !== null) stored.hrv_mean_rate_bpm = meanRate;
  if (raw.hrv_source === 'ecg' || raw.hrv_source === 'pulse') stored.hrv_source = raw.hrv_source;
  const intervals = numberIn('hrv_intervals', 5, 100);
  if (intervals !== null) stored.hrv_intervals = Math.round(intervals);
  const stress = numberIn('stress_score', 0, 100);
  if (stress !== null) stored.stress_score = stress;
  const category = text(raw.stress_category);
  if (category) stored.stress_category = category.slice(0, 20);
  const schema = numberIn('schema_version', 1, 1000);
  if (schema !== null) stored.schema_version = schema;
  const formula = numberIn('formula_version', 1, 1000);
  if (formula !== null) stored.formula_version = formula;
  const window = numberIn('hrv_window_seconds', 1, 60);
  if (window !== null) stored.hrv_window_seconds = window;
  return Object.keys(stored).length ? stored : null;
}

function scalarValues(raw: Record<string, unknown>): Values {
  return Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, typeof value === 'number' ? finite(value)
    : typeof value === 'string' || typeof value === 'boolean' ? value : null]));
}

export function imageUrl(raw: unknown): string | null {
  const value = text(raw);
  if (!value) return null;
  try {
    const url = new URL(value, 'https://local.invalid');
    if (value.startsWith('/') && url.origin === 'https://local.invalid') return url.pathname + url.search;
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function normalizeTranscript(patientId: string, id: string, data: unknown): Transcript | null {
  const item = record(data);
  if (text(item.patient_id) && item.patient_id !== patientId) return null;
  const segments = (Array.isArray(item.segments) ? item.segments : []).flatMap(value => {
    const segment = record(value), content = text(segment.text);
    const startMs = finite(segment.start_ms), endMs = finite(segment.end_ms);
    const untimed = segment.start_ms == null && segment.end_ms == null;
    return content && (untimed || (startMs !== null && endMs !== null && startMs >= 0 && endMs >= startMs))
      ? [{ startMs, endMs, speakerId: text(segment.speaker_id) ?? 'Unknown speaker', text: content, quality: text(segment.quality) }] : [];
  }).sort((a, b) => (a.startMs ?? Infinity) - (b.startMs ?? Infinity));
  return { id, patientId, sessionId: text(item.monitoring_session_id), startedAt: timestamp(item.started_at ?? item.captured_at),
    language: text(item.language), model: text(item.transcription_model ?? item.model), version: text(item.model_version),
    quality: text(item.quality), review: text(item.review_status), diarization: text(item.diarization_model),
    endedAt: timestamp(item.ended_at), receivedAt: timestamp(item.received_at), uploadedAt: timestamp(item.uploaded_at),
    deviceId: text(item.device_id), operator: text(item.operator) ?? text(item.operator_name), fullText: text(item.text), segments };
}
export function monitoringState(reading: Reading | null, now: number): MonitoringState {
  if (!reading) return 'waiting';
  if (reading.capturedAt === null || reading.capturedAt > now + 5000) return 'unknown';
  if (reading.recordingMode === 'submitted_snapshot') return 'recorded';
  return Math.max(0, now - reading.capturedAt) <= 3000 ? 'monitoring' : 'stale';
}
export function metric(reading: Reading | null, sensor: SensorName, field: string, now: number,
  recorded = false): number | null {
  const state = reading?.sensors[sensor];
  if (!state) return null;
  if (!recorded && !sensorFresh(reading, sensor, now)) return null;
  return finite(state.values[field]);
}
export function sensorFresh(reading: Reading | null, sensor: SensorName, now: number): boolean {
  const state = reading?.sensors[sensor];
  if (!state || monitoringState(reading, now) !== 'monitoring') return false;
  const age = Math.max(
    state.ageSeconds === null ? -Infinity : state.ageSeconds + Math.max(0, now - (reading?.capturedAt ?? now)) / 1000,
    state.capturedAt == null ? -Infinity : (now - state.capturedAt) / 1000,
  );
  if (!Number.isFinite(age) || age < 0) return false;
  return age <= (sensor === 'dht' ? 7 : 3);
}
export function displayNumber(value: number | null, decimals = 1): string {
  return value === null ? '—' : value.toFixed(decimals);
}
export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase();
}
export function formatTime(value: number | null, includeDate = false): string {
  if (value === null) return 'No reading yet';
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata',
    ...(includeDate ? { day: '2-digit', month: 'short', year: 'numeric' } : {}),
    hour: '2-digit', minute: '2-digit', hour12: false }).format(value);
}
export { waveformPath } from './trace.ts';
