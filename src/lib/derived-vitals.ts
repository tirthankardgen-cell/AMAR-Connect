import { finite, type Reading, type StoredDerivedVitals, type Waveform } from './model.ts';

export type DerivedVitalRow = { key: string; label: string; value: string; unit: string; note: string };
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
  hrv: HrvMetrics | null;
};
export type DerivedFreshness = { weight?: boolean; height?: boolean; ecg?: boolean; pulse?: boolean };

export const DERIVED_VITALS_SCHEMA_VERSION = 1;
export const DERIVED_VITALS_FORMULA_VERSION = 1;
export const HRV_WINDOW_SECONDS = 8;
export const MIN_HRV_INTERVALS = 5;
const MIN_SIGNAL_QUALITY = 50;

const unitKey = (unit: string | undefined, fallback: string) =>
  (unit ?? fallback).trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, '');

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
  const quality = finite(sensor?.values.quality_percent);
  if (quality !== null && quality < MIN_SIGNAL_QUALITY) return null;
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
  const weightKg = freshness?.weight === false
    ? null : kilograms(finite(reading.sensors.weight?.values.weight), reading.units?.weight ?? 'kg');
  const heightM = freshness?.height === false
    ? null : metres(finite(reading.sensors.height?.values.height), reading.units?.height ?? 'mm');
  let bmi = weightKg !== null && heightM !== null ? weightKg / (heightM * heightM) : null;
  let bsaM2 = weightKg !== null && heightM !== null ? Math.sqrt((heightM * 100 * weightKg) / 3600) : null;
  if (!Number.isFinite(bmi)) bmi = null;
  if (!Number.isFinite(bsaM2)) bsaM2 = null;
  const stored = reading.derivedVitals;
  const storedInputsAllowed = freshness?.weight !== false && freshness?.height !== false;
  if (bmi === null && storedInputsAllowed) {
    const value = finite(stored?.bmi_kg_m2);
    if (value !== null && value > 0 && value <= 500) bmi = value;
  }
  if (bsaM2 === null && storedInputsAllowed) {
    const value = finite(stored?.bsa_m2);
    if (value !== null && value > 0 && value <= 10) bsaM2 = value;
  }
  // Prefer a stored derived result for the same capture; otherwise compute it
  // from the fresh eight-second traces. Stored data never overrides raw inputs.
  let hrv = storedHrv(reading, freshness);
  if (!hrv && freshness?.ecg !== false) hrv = waveformHrv(reading, 'ecg');
  if (!hrv && freshness?.pulse !== false) hrv = waveformHrv(reading, 'pulse');
  return {
    weightKg, heightM, bmi,
    bmiCategory: bmi !== null ? adultBmiCategory(bmi, age) : null,
    bsaM2, hrv,
  };
}

export function derivedVitalRows(
  reading: Reading,
  age: number | null,
  freshness?: DerivedFreshness,
): DerivedVitalRow[] {
  const derived = deriveVitals(reading, age, freshness), rows: DerivedVitalRow[] = [];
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
  if (derived.hrv) {
    const optical = derived.hrv.source === 'pulse';
    const source = optical ? '8 s optical pulse' : '8 s ECG';
    const intervalName = optical ? 'pulse intervals' : 'RR intervals';
    const storedNote = derived.hrv.fromStored ? ' · stored derived' : '';
    rows.push({
      key: 'hrv_rmssd', label: 'Short-term HRV (RMSSD, 8 s, derived)',
      value: derived.hrv.rmssdMs.toFixed(0), unit: 'ms',
      note: `${source} beat-to-beat · ${derived.hrv.intervals} ${intervalName}${storedNote} · screening only`,
    });
    rows.push({
      key: 'hrv_sdnn', label: 'Short-term HRV (SDNN, 8 s, derived)',
      value: derived.hrv.sdnnMs.toFixed(0), unit: 'ms',
      note: `${source} short window · not a clinical HRV report`,
    });
    rows.push({
      key: 'stress', label: 'Estimated stress level (screening heuristic, derived)',
      value: String(derived.hrv.stressScore), unit: '/ 100',
      note: `${derived.hrv.stressCategory} · relative ${optical ? 'pulse' : 'ECG'} variability heuristic${storedNote} · not a diagnosis`,
    });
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
  let present = false;
  if (derived.bmi !== null) {
    stored.bmi_kg_m2 = Math.round(derived.bmi * 100) / 100;
    present = true;
  }
  if (derived.bsaM2 !== null) {
    stored.bsa_m2 = Math.round(derived.bsaM2 * 100) / 100;
    present = true;
  }
  if (derived.hrv) {
    stored.hrv_rmssd_ms = Math.round(derived.hrv.rmssdMs * 10) / 10;
    stored.hrv_sdnn_ms = Math.round(derived.hrv.sdnnMs * 10) / 10;
    stored.hrv_mean_rate_bpm = Math.round(derived.hrv.meanRateBpm * 10) / 10;
    stored.hrv_source = derived.hrv.source;
    stored.hrv_intervals = derived.hrv.intervals;
    stored.stress_score = derived.hrv.stressScore;
    stored.stress_category = derived.hrv.stressCategory;
    stored.hrv_window_seconds = HRV_WINDOW_SECONDS;
    present = true;
  }
  return present ? stored : null;
}
