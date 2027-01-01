import { finite, type Reading, type SensorName } from './model.ts';
import {
  adultReference, calculatedRows, cuffReading, deriveVitals, derivedVitalRows, usableSource,
  type DerivedFreshness, type DerivedVitalRow,
} from './derived-vitals.ts';
import type { PatientReport, ReportScope } from './patient-history.ts';

export type VitalRow = DerivedVitalRow;
export type VitalCapture = { capturedAt: number | null; measured: VitalRow[]; calculated: VitalRow[] };
export type VitalReport = {
  patient: Pick<PatientReport['patient'], 'id' | 'displayId' | 'name' | 'age' | 'sex'>;
  preview: boolean;
  captures: VitalCapture[];
};

export const fahrenheit = (celsius: number) => celsius * 9 / 5 + 32;
export const referenceHeading = (age: number | null) =>
  age !== null && age >= 18 ? 'Typical adult range' : 'Comparison';

const neat = (n: number) => String(Math.round(n * 100) / 100);

// Only these patient readings can appear in a report. Free text, raw sensor
// fields, contact details and waveform samples never cross the export boundary.
export function patientVitals(r: Reading, age: number | null, freshness?: DerivedFreshness): VitalCapture {
  const measured: VitalRow[] = [];
  const d = deriveVitals(r, age, freshness);
  const range = (value: string) => adultReference(age, value);
  const add = (key: string, label: string, value: string, unit: string, note: string, reference: string) =>
    measured.push({ key, label, value, unit, note, reference });
  function sample(name: SensorName, field: string, label: string, unit: string, note: string,
    reference: string, format = neat) {
    const sensor = r.sensors[name];
    const v = finite(sensor?.values[field]);
    if (!sensor || v === null) return;
    const expired = freshness?.[name] === false;
    const sourceUnit = r.units?.[field]?.trim().toLowerCase();
    const valid = usableSource(sensor, name === 'mlx' ? 5 : 3) &&
      (name !== 'ecg' || r.ecgEnabled !== false) &&
      (field !== 'object_c' || !sourceUnit || ['degc', '°c', 'c', 'celsius'].includes(sourceUnit)) &&
      (field !== 'spo2_percent' || (v >= 0 && v <= 100 && (!sourceUnit || sourceUnit === '%'))) &&
      (field !== 'heart_rate_bpm' || (v > 0 && (!sourceUnit || sourceUnit === 'bpm')));
    if (expired || !valid) {
      add(field + name, label, 'Unavailable', '', expired ? 'No recent reading' : 'Check the measurement', 'No comparison');
    } else {
      add(field + name, label, format(v), unit, note, reference);
    }
  }

  const cuff = cuffReading(r, freshness);
  if (cuff?.pair) {
    add('bp', 'Blood pressure (BP)', neat(cuff.pair.systolic) + '/' + neat(cuff.pair.diastolic),
      'mmHg', 'Top and bottom numbers', range('90–119 / 60–79 mmHg'));
  } else if (cuff) {
    add('bp', 'Blood pressure (BP)', 'Unavailable', '', 'Check both cuff readings', 'No comparison');
  }
  const heartRange = range('60–100 beats/min at rest');
  sample('pulse', 'heart_rate_bpm', 'Heart rate', 'beats/min', 'Finger sensor (optical)', heartRange);
  sample('pulse', 'spo2_percent', 'Blood oxygen (SpO₂)', '%', 'Estimated by the finger sensor', range('95–100% near sea level'));
  sample('mlx', 'object_c', 'Body temperature', '°F', 'Infrared skin reading', 'Varies by skin site', n => fahrenheit(n).toFixed(1));
  if (d.weightKg !== null) {
    const h = d.heightM;
    const guide = h === null ? 'Depends on height' :
      range(`About ${(18.5 * h * h).toFixed(1)}–${(24.9 * h * h).toFixed(1)} kg at this height`);
    add('weight', 'Weight', neat(d.weightKg), 'kg', h && age !== null && age >= 18 ? 'Compared using adult BMI' : '', guide);
  }
  if (d.heightM !== null) add('height', 'Height', neat(d.heightM * 100), 'cm', '', 'Varies from person to person');
  sample('ecg', 'heart_rate_bpm', 'Heart rate (ECG)', 'beats/min', 'Electrical heart signal', heartRange);
  const candidate = candidateRate(r);
  if (candidate !== null && freshness?.ecg !== false) {
    add('ecg_candidate', 'Possible ECG rate', neat(candidate), 'beats/min', 'Unreliable signal', 'No comparison');
  }
  return { capturedAt: r.capturedAt, measured, calculated: calculatedRows(d, age) };
}

function candidateRate(r: Reading) {
  const ecg = r.sensors.ecg;
  const value = finite(ecg?.values.candidate_bpm);
  if (!ecg || r.ecgEnabled === false || value === null || value <= 0 ||
      finite(ecg.values.heart_rate_bpm) !== null || (ecg.ageSeconds ?? 0) > 3 ||
      /stale|disconnected|disabled|lead[ _-]off/i.test(ecg.status)) return null;
  return value;
}

export function hasPatientVitals(r: Reading) {
  const { pulse, ecg, mlx, weight, height } = r.sensors;
  return [pulse?.values.heart_rate_bpm, pulse?.values.spo2_percent, ecg?.values.heart_rate_bpm,
    candidateRate(r), mlx?.values.object_c, weight?.values.weight, height?.values.height]
    .some(v => finite(v) !== null) || !!cuffReading(r) || derivedVitalRows(r, null).length > 0;
}

// Visit order may reflect a late note or transcript. Scope by the original
// measurement times. Unassigned captures do not imply a shared visit.
export function vitalReadings(report: PatientReport, scope: ReportScope) {
  const readings = report.visits.flatMap(v => v.readings)
    .filter(r => r.patientId === report.patient.id && hasPatientVitals(r))
    .sort((a, b) => (b.capturedAt ?? -Infinity) - (a.capturedAt ?? -Infinity) || a.id.localeCompare(b.id));
  if (scope === 'full') return readings;
  const latest = readings[0]?.sessionId;
  return latest ? readings.filter(r => r.sessionId === latest) : readings.slice(0, 1);
}

export function reportForScope(report: PatientReport, scope: ReportScope): VitalReport {
  const { id, displayId, name, age, sex } = report.patient;
  const captures = vitalReadings(report, scope).map(r => patientVitals(r, age))
    .filter(c => c.measured.length || c.calculated.length);
  return { patient: { id, displayId, name, age, sex }, preview: report.preview, captures };
}
