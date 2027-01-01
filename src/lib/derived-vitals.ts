import { finite, type Reading, type Sensor, type SensorName, type StoredDerivedVitals, type Waveform } from './model.ts';

export type DerivedVitalRow = {
  key: string; label: string; value: string; unit: string; note: string; reference: string;
};
export type BloodPressure = { systolic: number; diastolic: number };
export type HrvSource = 'ecg' | 'pulse';
export type HrvMetrics = {
  source: HrvSource;
  intervals: number;
  meanRateBpm: number;
  rmssdMs: number;
  sdnnMs: number;
  stressScore: number;
  stressCategory: 'Low' | 'Moderate' | 'High';
  fromStored: boolean;
};
export type DerivedVitals = {
  weightKg: number | null;
  heightM: number | null;
  bmi: number | null;
  bmiCategory: string | null;
  bsaM2: number | null;
  pulseIntervalMs: number | null;
  pulsePressure: number | null;
  meanArterialPressure: number | null;
  shockIndex: number | null;
  hrv: HrvMetrics | null;
};
export type DerivedFreshness = Partial<Record<SensorName, boolean>>;

export const DERIVED_VITALS_SCHEMA_VERSION = 2;
export const DERIVED_VITALS_FORMULA_VERSION = 2;
export const HRV_WINDOW_SECONDS = 8;
export const MIN_HRV_INTERVALS = 5;
const MIN_SIGNAL_QUALITY = 50;

const unitKey = (unit: string | undefined, fallback: string) =>
  (unit ?? fallback).trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, '');

// Capture-time validity is independent of how long ago the record was uploaded.
const invalidStatus = /invalid|stale|disconnected|disabled|poor|unreliable|noisy|weak|unstable|error|failed|not fitted|not sampled|waiting|needs |collecting|no data|no signal|lost|raw|bench|uncalibrated|lead off|unavailable/i;
export function usableSource(sensor: Sensor, maxAge = 3) {
  const quality = sensor.values.quality_percent;
  return (sensor.ageSeconds === null || sensor.ageSeconds <= maxAge) &&
    (sensor.status === 'Status unavailable' || !invalidStatus.test(sensor.status.replaceAll('_', ' '))) &&
    (quality === undefined || (typeof quality === 'number' && quality >= MIN_SIGNAL_QUALITY && quality <= 100));
}

// Accept one complete cuff pair. Never infer BP from a barometer, raw cuff
// counts, ECG, optical signal or two different sensor groups.
export const cuffNames = ['bp', 'blood_pressure', 'pressure'] as const;
export function cuffReading(reading: Reading, freshness?: DerivedFreshness) {
  for (const name of cuffNames) {
    const sensor = reading.sensors[name];
    if (!sensor) continue;
    const v = sensor.values;
    const keys = [
      ['systolic_mmhg', 'diastolic_mmhg'], ['sbp_mmhg', 'dbp_mmhg'], ['systolic', 'diastolic'],
    ].find(([s, d]) => s in v || d in v);
    if (!keys) continue;
    const [s, d] = keys;
    const fallback = s.endsWith('_mmhg') ? 'mmhg' : '';
    const units = [reading.units?.[name], reading.units?.[s], reading.units?.[d]].filter(u => u !== undefined);
    const mmHg = units.length ? units.every(u => unitKey(u, '') === 'mmhg') : !!fallback;
    const systolic = finite(v[s]), diastolic = finite(v[d]);
    const pair: BloodPressure | null = freshness?.[name] !== false && usableSource(sensor) && mmHg &&
      systolic !== null && diastolic !== null && systolic > diastolic && diastolic > 0 && systolic <= 400
      ? { systolic, diastolic } : null;
    return { name, sensor, pair };
  }
  return null;
}

function opticalRate(reading: Reading, freshness?: DerivedFreshness) {
  const sensor = reading.sensors.pulse;
  if (freshness?.pulse === false || !sensor || !usableSource(sensor) ||
      unitKey(reading.units?.heart_rate_bpm, 'bpm') !== 'bpm') return null;
  const bpm = finite(sensor.values.heart_rate_bpm);
  return bpm !== null && bpm >= 20 && bpm <= 300 ? bpm : null;
}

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

type Series = { t: number[]; v: number[]; dt: number };

function longestSegment(wave: Waveform | undefined, maxGapSeconds: number): Series | null {
  if (!wave || wave.clear || wave.times.length !== wave.values.length || wave.times.length < 24) return null;
  const segments: { t: number[]; v: number[] }[] = [];
  let current: { t: number[]; v: number[] } = { t: [], v: [] };
  let last = NaN;
  const flush = () => {
    if (current.t.length) segments.push(current);
    current = { t: [], v: [] };
  };
  for (let i = 0; i < wave.times.length; i++) {
    const t = wave.times[i] / 1000;
    const v = wave.values[i];
    if (!Number.isFinite(t) || !Number.isFinite(v)) {
      flush();
      last = NaN;
      continue;
    }
    if (current.t.length && (!(t > last) || t - last > maxGapSeconds)) flush();
    current.t.push(t);
    current.v.push(v);
    last = t;
  }
  flush();
  let best = segments[0];
  for (const segment of segments) {
    if (!best || segment.t[segment.t.length - 1] - segment.t[0] > best.t[best.t.length - 1] - best.t[0]) {
      best = segment;
    }
  }
  if (!best || best.t.length < 24 || best.t[best.t.length - 1] - best.t[0] < 5) return null;
  const steps = best.t.slice(1).map((value, index) => value - best.t[index]).sort((a, b) => a - b);
  const dt = steps[Math.floor(steps.length / 2)];
  return dt > 0 && Number.isFinite(dt) ? { ...best, dt } : null;
}

function movingAverage(values: number[], window: number): number[] {
  const size = Math.max(1, Math.round(window));
  const prefix = new Float64Array(values.length + 1);
  for (let i = 0; i < values.length; i++) prefix[i + 1] = prefix[i] + values[i];
  const half = Math.floor(size / 2);
  return values.map((_, i) => {
    const start = Math.max(0, i - half);
    const end = Math.min(values.length - 1, i + half);
    return (prefix[end + 1] - prefix[start]) / (end - start + 1);
  });
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position), upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

function peakTime(times: number[], values: number[], index: number): number {
  if (index <= 0 || index >= values.length - 1) return times[index];
  const left = values[index - 1], middle = values[index], right = values[index + 1];
  const denominator = left - 2 * middle + right;
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-12) return times[index];
  const offset = Math.max(-0.5, Math.min(0.5, 0.5 * (left - right) / denominator));
  const step = times[index + 1] - times[index];
  return times[index] + offset * step;
}

function choosePeaks(candidates: { i: number; score: number }[], minDistance: number): number[] {
  const chosen: number[] = [];
  for (const candidate of [...candidates].sort((a, b) => b.score - a.score)) {
    if (chosen.every((index) => Math.abs(index - candidate.i) >= minDistance)) chosen.push(candidate.i);
  }
  return chosen.sort((a, b) => a - b);
}

function detectEcgPeaks(series: Series): number[] | null {
  const { t, v, dt } = series;
  if (v.length < 60) return null;
  const baseline = movingAverage(v, Math.max(3, Math.round(0.2 / dt)));
  const highPass = v.map((value, i) => value - baseline[i]);
  const qrs = movingAverage(highPass, Math.max(1, Math.round(0.04 / dt)));
  const slope = qrs.map((value, i) => (i ? value - qrs[i - 1] : 0));
  const energy = movingAverage(slope.map((value) => value * value), Math.max(3, Math.round(0.104 / dt)));
  const floor = percentile(energy, 0.2), p95 = percentile(energy, 0.95);
  const threshold = floor + Math.max(1e-12, p95 * 0.25, floor * 5);
  const candidates: { i: number; score: number }[] = [];
  for (let i = 1; i < energy.length - 1; i++) {
    if (t[i] - t[0] < 0.15 || t[t.length - 1] - t[i] < 0.15) continue;
    if (energy[i] > energy[i - 1] && energy[i] >= energy[i + 1] && energy[i] >= threshold) {
      candidates.push({ i, score: energy[i] });
    }
  }
  const chosen = choosePeaks(candidates, Math.max(1, Math.round(0.27 / dt)));
  if (chosen.length < MIN_HRV_INTERVALS + 1) return null;
  return chosen.map((index) => peakTime(t, energy, index));
}

function detectPulsePeaks(series: Series): number[] | null {
  const { t, v, dt } = series;
  if (v.length < 24) return null;
  const smooth = movingAverage(v, Math.max(1, Math.round(0.08 / dt)));
  const baseline = movingAverage(smooth, Math.max(3, Math.round(0.6 / dt)));
  const signal = smooth.map((value, i) => value - baseline[i]);
  const rms = Math.sqrt(signal.reduce((sum, value) => sum + value * value, 0) / signal.length);
  if (!Number.isFinite(rms) || rms <= 0) return null;
  const candidates: { i: number; score: number }[] = [];
  for (let i = 2; i < signal.length - 2; i++) {
    if (signal[i] > signal[i - 1] && signal[i] >= signal[i + 1] && signal[i] >= rms * 0.35) {
      candidates.push({ i, score: signal[i] });
    }
  }
  const chosen = choosePeaks(candidates, Math.max(1, Math.round(0.3 / dt)));
  if (chosen.length < MIN_HRV_INTERVALS + 1) return null;
  return chosen.map((index) => peakTime(t, signal, index));
}

// Product heuristic only: lower relative variability (RMSSD / mean interval)
// maps to a higher 0-100 score. It is not a validated clinical stress scale.
export function stressFromVariability(rmssdMs: number, meanIntervalMs: number) {
  if (!Number.isFinite(rmssdMs) || !Number.isFinite(meanIntervalMs) || rmssdMs < 0 || meanIntervalMs <= 0) return null;
  const ratio = rmssdMs / meanIntervalMs;
  const score = Math.round(100 * Math.min(1, Math.max(0, (0.08 - ratio) / 0.065)));
  return {
    score,
    category: (score < 34 ? 'Low' : score < 67 ? 'Moderate' : 'High') as 'Low' | 'Moderate' | 'High',
  };
}

function hrvFromPeaks(
  source: HrvSource,
  peaks: number[] | null,
  sensorRate: number | null,
): HrvMetrics | null {
  if (!peaks || peaks.length < MIN_HRV_INTERVALS + 1) return null;
  const intervalsMs = peaks.slice(1).map((value, index) => (value - peaks[index]) * 1000);
  if (intervalsMs.some((value) => !Number.isFinite(value) || value < 270 || value > 1600)) return null;
  if (intervalsMs.length < MIN_HRV_INTERVALS) return null;
  const meanIntervalMs = intervalsMs.reduce((sum, value) => sum + value, 0) / intervalsMs.length;
  const meanRateBpm = 60000 / meanIntervalMs;
  if (!(meanRateBpm >= 40 && meanRateBpm <= 220)) return null;
  if (sensorRate !== null && Math.abs(meanRateBpm - sensorRate) > Math.max(12, sensorRate * 0.2)) return null;
  const sdnnMs = Math.sqrt(intervalsMs.reduce((sum, value) => sum + (value - meanIntervalMs) ** 2, 0) / intervalsMs.length);
  const rmssdMs = Math.sqrt(
    intervalsMs.slice(1).reduce((sum, value, index) => sum + (value - intervalsMs[index]) ** 2, 0) / (intervalsMs.length - 1),
  );
  const stress = stressFromVariability(rmssdMs, meanIntervalMs);
  if (!stress || !Number.isFinite(sdnnMs)) return null;
  return {
    source, intervals: intervalsMs.length, meanRateBpm, rmssdMs, sdnnMs,
    stressScore: stress.score, stressCategory: stress.category, fromStored: false,
  };
}

function waveformHrv(reading: Reading, source: HrvSource): HrvMetrics | null {
  const sensor = reading.sensors[source];
  if (!sensor || !usableSource(sensor) || finite(sensor.values.quality_percent) === null ||
      (source === 'ecg' && reading.ecgEnabled === false)) return null;
  const sensorRate = finite(sensor?.values.heart_rate_bpm);
  if (source === 'ecg') {
    const series = longestSegment(reading.waveforms.ecg, 0.12);
    if (!series) return null;
    return hrvFromPeaks(source, detectEcgPeaks(series), sensorRate);
  }
  const series = longestSegment(reading.waveforms.pulse, 0.2);
  if (!series) return null;
  return hrvFromPeaks(source, detectPulsePeaks(series), sensorRate);
}

function storedHrv(reading: Reading, freshness?: DerivedFreshness): HrvMetrics | null {
  const stored = reading.derivedVitals;
  if (!stored || (stored.hrv_source !== 'ecg' && stored.hrv_source !== 'pulse')) return null;
  if (freshness?.[stored.hrv_source] === false) return null;
  const sensor = reading.sensors[stored.hrv_source];
  if ((sensor && !usableSource(sensor)) || reading.waveforms[stored.hrv_source]?.clear ||
      (stored.hrv_source === 'ecg' && reading.ecgEnabled === false) ||
      (stored.hrv_window_seconds != null && stored.hrv_window_seconds !== HRV_WINDOW_SECONDS)) return null;
  const rmssdMs = finite(stored.hrv_rmssd_ms), sdnnMs = finite(stored.hrv_sdnn_ms);
  const stressScore = finite(stored.stress_score);
  const intervals = finite(stored.hrv_intervals);
  const meanRateBpm = finite(stored.hrv_mean_rate_bpm);
  if (rmssdMs === null || rmssdMs < 0 || rmssdMs > 1000) return null;
  if (sdnnMs === null || sdnnMs < 0 || sdnnMs > 1000) return null;
  if (stressScore === null || stressScore < 0 || stressScore > 100) return null;
  if (intervals === null || intervals < MIN_HRV_INTERVALS || intervals > 100) return null;
  if (meanRateBpm === null || meanRateBpm < 40 || meanRateBpm > 220) return null;
  const category = stressScore < 34 ? 'Low' : stressScore < 67 ? 'Moderate' : 'High';
  return {
    source: stored.hrv_source, intervals, meanRateBpm, rmssdMs, sdnnMs,
    stressScore: Math.round(stressScore), stressCategory: category, fromStored: true,
  };
}

// Derived values are computed from the same capture. Raw measurements, units,
// source times and optical/ECG rate identities are never changed.
export function deriveVitals(
  reading: Reading,
  age: number | null,
  freshness?: DerivedFreshness,
): DerivedVitals {
  const { weight, height, pulse } = reading.sensors;
  const weightKg = freshness?.weight === false || !weight || !usableSource(weight)
    ? null : kilograms(finite(weight.values.weight), reading.units?.weight);
  const heightM = freshness?.height === false || !height || !usableSource(height)
    ? null : metres(finite(height.values.height), reading.units?.height);
  let bmi = weightKg !== null && heightM !== null ? weightKg / (heightM * heightM) : null;
  let bsaM2 = weightKg !== null && heightM !== null ? Math.sqrt((heightM * 100 * weightKg) / 3600) : null;
  if (!Number.isFinite(bmi)) bmi = null;
  if (!Number.isFinite(bsaM2)) bsaM2 = null;
  const stored = reading.derivedVitals;
  const storedInputsAllowed = !weight && !height && freshness?.weight !== false && freshness?.height !== false;
  if (bmi === null && storedInputsAllowed) {
    const value = finite(stored?.bmi_kg_m2);
    if (value !== null && value > 0 && value <= 500) bmi = value;
  }
  if (bsaM2 === null && storedInputsAllowed) {
    const value = finite(stored?.bsa_m2);
    if (value !== null && value > 0 && value <= 10) bsaM2 = value;
  }
  const rate = opticalRate(reading, freshness);
  const cuff = cuffReading(reading, freshness);
  const bp = cuff?.pair;
  const canReadStoredPulse = !pulse && freshness?.pulse !== false;
  const canReadStoredBp = cuffNames.every(name => !reading.sensors[name] && freshness?.[name] !== false);
  const pulseIntervalMs = rate !== null ? 60_000 / rate
    : canReadStoredPulse ? finite(stored?.pulse_interval_ms) : null;
  const pulsePressure = bp ? bp.systolic - bp.diastolic
    : canReadStoredBp ? finite(stored?.pulse_pressure_mmhg) : null;
  const meanArterialPressure = bp ? (bp.systolic + 2 * bp.diastolic) / 3
    : canReadStoredBp ? finite(stored?.mean_arterial_pressure_mmhg) : null;
  const simultaneous = cuff?.sensor.capturedAt == null || pulse?.capturedAt == null ||
    Math.abs(cuff.sensor.capturedAt - pulse.capturedAt) <= 3000;
  const shockIndex = rate !== null && bp && simultaneous ? rate / bp.systolic
    : canReadStoredPulse && canReadStoredBp ? finite(stored?.shock_index) : null;

  let hrv = storedHrv(reading, freshness);
  if (!hrv && freshness?.ecg !== false) hrv = waveformHrv(reading, 'ecg');
  if (!hrv && freshness?.pulse !== false) hrv = waveformHrv(reading, 'pulse');
  return {
    weightKg, heightM, bmi,
    bmiCategory: bmi !== null ? adultBmiCategory(bmi, age) : null,
    bsaM2, pulseIntervalMs, pulsePressure, meanArterialPressure, shockIndex, hrv,
  };
}

// References are general comparisons for adults at rest. They never assign
// diagnoses, trigger alerts or set targets for an individual patient.
export function adultReference(age: number | null, range: string) {
  if (age === null || !Number.isFinite(age)) return 'Age needed for comparison';
  return age < 18 ? 'Varies with age in children' : range;
}

export function derivedVitalRows(
  reading: Reading,
  age: number | null,
  freshness?: DerivedFreshness,
): DerivedVitalRow[] {
  return calculatedRows(deriveVitals(reading, age, freshness), age);
}

export function calculatedRows(d: DerivedVitals, age: number | null) {
  const rows: DerivedVitalRow[] = [];
  const add = (key: string, label: string, value: string, unit: string, note: string, reference: string) =>
    rows.push({ key, label, value, unit, note, reference });
  if (d.bmi !== null) add('bmi', 'Body mass index (BMI)', d.bmi.toFixed(1), 'kg/m²',
    'Weight relative to height', adultReference(age, '18.5 to under 25 kg/m²'));
  if (d.bsaM2 !== null) add('bsa', 'Body surface area', d.bsaM2.toFixed(2), 'm²',
    'Estimated from height and weight', 'Depends on body size');
  if (d.pulsePressure !== null) add('pulse_pressure', 'Pulse pressure', String(Math.round(d.pulsePressure * 10) / 10), 'mmHg',
    'Top minus bottom BP number', adultReference(age, 'About 40 mmHg'));
  if (d.meanArterialPressure !== null) add('map', 'Average blood pressure', d.meanArterialPressure.toFixed(1), 'mmHg',
    'Estimated over one heartbeat (MAP)', adultReference(age, 'About 70–100 mmHg'));
  if (d.pulseIntervalMs !== null) add('pulse_interval', 'Time between pulses', (d.pulseIntervalMs / 1000).toFixed(2), 'seconds',
    'Average from finger pulse rate', adultReference(age, '0.60–1 second at rest'));
  if (d.shockIndex !== null) add('shock_index', 'Pulse-to-pressure ratio', d.shockIndex.toFixed(2), '',
    'Pulse rate divided by top BP number', adultReference(age, 'Often 0.5–0.7 at rest'));
  if (d.hrv) {
    const h = d.hrv, optical = h.source === 'pulse';
    const source = optical ? 'finger pulse' : 'ECG';
    const reference = 'No standard 8-second range';
    add('hrv_rmssd', 'Beat-to-beat change', h.rmssdMs.toFixed(0), 'ms',
      `RMSSD from 8 seconds of ${source}`, reference);
    add('hrv_sdnn', 'Spread in beat timing', h.sdnnMs.toFixed(0), 'ms',
      `SDNN from 8 seconds of ${source}`, reference);
    add('stress', 'Experimental stress score', String(h.stressScore), '/ 100',
      `Based only on ${source} timing`, 'No validated medical range');
  }
  return rows;
}

export function storedDerivedVitals(
  reading: Reading,
  derived: DerivedVitals = deriveVitals(reading, null),
): StoredDerivedVitals | null {
  const stored: StoredDerivedVitals = {
    schema_version: DERIVED_VITALS_SCHEMA_VERSION,
    formula_version: DERIVED_VITALS_FORMULA_VERSION,
  };
  if (derived.bmi !== null) {
    stored.bmi_kg_m2 = Math.round(derived.bmi * 100) / 100;
  }
  if (derived.bsaM2 !== null) {
    stored.bsa_m2 = Math.round(derived.bsaM2 * 100) / 100;
  }
  if (derived.pulseIntervalMs !== null) stored.pulse_interval_ms = Math.round(derived.pulseIntervalMs);
  if (derived.pulsePressure !== null) stored.pulse_pressure_mmhg = Math.round(derived.pulsePressure * 10) / 10;
  if (derived.meanArterialPressure !== null)
    stored.mean_arterial_pressure_mmhg = Math.round(derived.meanArterialPressure * 10) / 10;
  if (derived.shockIndex !== null) stored.shock_index = Math.round(derived.shockIndex * 100) / 100;
  if (derived.hrv) {
    stored.hrv_rmssd_ms = Math.round(derived.hrv.rmssdMs * 10) / 10;
    stored.hrv_sdnn_ms = Math.round(derived.hrv.sdnnMs * 10) / 10;
    stored.hrv_mean_rate_bpm = Math.round(derived.hrv.meanRateBpm * 10) / 10;
    stored.hrv_source = derived.hrv.source;
    stored.hrv_intervals = derived.hrv.intervals;
    stored.stress_score = derived.hrv.stressScore;
    stored.stress_category = derived.hrv.stressCategory;
    stored.hrv_window_seconds = HRV_WINDOW_SECONDS;
  }
  return Object.keys(stored).length > 2 ? stored : null;
}
