import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReading, sensorFresh } from '../src/lib/model.ts';
import { deriveVitals, storedDerivedVitals } from '../src/lib/derived-vitals.ts';
import { buildVisits } from '../src/lib/patient-history.ts';
import { patientVitals, reportForScope } from '../src/lib/vital-signs.ts';
import { previewPatients, previewReading } from '../src/lib/preview.ts';

const pulse = { status: 'Pulse detected', captured_at: 10000,
  values: { heart_rate_bpm: 76, spo2_percent: 98, quality_percent: 94 } };
const bp = { status: 'ready', captured_at: 10000, values: { systolic_mmhg: 116, diastolic_mmhg: 76 } };
const capture = (sensors: object, extra = {}) => normalizeReading('p', 'reading', { sensors, ...extra })!;

test('the website and gateway derive the same values for a qualified pulse and cuff', () => {
  const reading = capture({ pulse }, { module1: { bp } });
  const raw = structuredClone(reading);
  const stored = storedDerivedVitals(reading);
  assert.deepEqual(stored, {
    schema_version: 2, formula_version: 2, pulse_interval_ms: 789,
    pulse_pressure_mmhg: 40, mean_arterial_pressure_mmhg: 89.3, shock_index: 0.66,
  });
  assert.deepEqual(reading, raw);
  const storedOnly = capture({}, { derived_vitals: stored });
  assert.deepEqual(patientVitals(storedOnly, 25).calculated, patientVitals(reading, 25).calculated);
  const other = capture({ blood_pressure: { unit: 'mm Hg', values: { systolic: 120, diastolic: 80 } } });
  assert.equal(storedDerivedVitals(other)?.mean_arterial_pressure_mmhg, 93.3);
  assert.equal(deriveVitals(other, 32).shockIndex, null);
});

test('never mix sensor groups or turn bench counts, ambient pressure or bad units into BP', () => {
  for (const sensors of [
    { bmp: { values: { pressure_hpa: 1013, ...bp.values } }, pressure: { values: { raw: 125 } } },
    { bp: { values: { systolic: 116, diastolic: 76 } } },
    { bp: { ...bp, unit: 'kPa' } },
    { bp: { ...bp, status: 'unreliable' } },
    { bp: { ...bp, age_seconds: 4 } },
    { bp: { values: { systolic_mmhg: 116 } }, pressure: { values: { diastolic_mmhg: 76 } } },
    ...[null, 0, -80, 120, '77', Infinity].map(value => ({ bp: { values: { ...bp.values, diastolic_mmhg: value } } })),
  ]) {
    assert.equal(storedDerivedVitals(capture(sensors)), null);
    assert.ok(!patientVitals(capture(sensors), 30).measured.some(m => m.value.includes('/')));
  }
});

test('stale sources, disabled ECG and poor signal cannot be replaced by previously stored calculations', () => {
  const stored = storedDerivedVitals(previewReading('DEMO-001')!);
  const r = capture({
    bp: { ...bp, status: 'Invalid' },
    pulse: { ...pulse, values: { ...pulse.values, quality_percent: 0 } },
    ecg: { status: 'noisy', values: { candidate_bpm: 72, quality_percent: 0 } },
  }, {
    ecg_enabled: false, derived_vitals: stored,
    module3: { height: { value: 1700, status: 'ready' }, weight: { value: 68, status: 'needs_calibration' } },
  });
  assert.equal(storedDerivedVitals(r), null);
  assert.ok(!patientVitals(r, 32).measured.some(row => row.label.includes('ECG')));
  const valid = capture({ pulse, bp });
  assert.equal(deriveVitals(valid, 32, { bp: false }).pulsePressure, null);
  assert.equal(deriveVitals(valid, 32, { pulse: false }).shockIndex, null);
  assert.equal(deriveVitals(capture({ pulse, bp: { ...bp, captured_at: 13100 } }), 32).shockIndex, null);
  assert.equal(deriveVitals(capture({ bp, ecg: pulse }), 32).shockIndex, null);
  assert.equal(deriveVitals(capture({ pulse, bp }, { units: { heart_rate_bpm: 'Hz' } }), 32).pulseIntervalMs, null);
  const live = capture({ pulse }, { captured_at: 11000 });
  assert.ok(sensorFresh(live, 'pulse', 11500));
  assert.ok(!sensorFresh(live, 'pulse', 13001));
});

test('mismatched units, old scale samples and disconnected ECG never become patient results', () => {
  const reading = capture({
    pulse, mlx: { values: { object_c: 98.2 } },
    ecg: { status: 'Lead off', values: { candidate_bpm: 72 } },
  }, {
    units: { heart_rate_bpm: 'Hz', object_c: 'degF', spo2_percent: 'fraction' },
    module3: { weight: { value: 68, age_seconds: 9 }, height: { value: 1700 } },
  });
  const rows = patientVitals(reading, 32);
  assert.deepEqual(rows.measured.map(r => r.value), ['Unavailable', 'Unavailable', 'Unavailable', '170']);
  assert.deepEqual(rows.calculated, []);
});

test('plain-language comparisons are age appropriate, source specific and free of device metadata', () => {
  const sample = previewReading('DEMO-001')!;
  const { measured, calculated } = patientVitals(sample, 32);
  assert.deepEqual(measured.map(row => row.value), ['116/76', '76', '98.7', '92.8', '68', '170', '75']);
  assert.match(measured[1].reference, /60–100/);
  assert.match(measured[2].reference, /95–100%/);
  assert.match(measured[3].reference, /skin/);
  assert.match(measured[4].reference, /at this height/);
  assert.equal(calculated.find(row => row.key === 'pulse_interval')?.value, '0.79');
  for (const age of [null, 17, 0]) {
    const c = patientVitals(sample, age);
    assert.ok([...c.measured, ...c.calculated].every(row => !/60–100|18\.5|95–100|90–119|0\.5–0\.7|at this height/.test(row.reference)));
  }
  const untrusted = capture({ ecg: { values: { candidate_bpm: 77 }, status: 'Noisy' } });
  assert.match(patientVitals(untrusted, 32).measured[0].note, /Unreliable/);
  assert.equal(storedDerivedVitals(untrusted), null);
});

test('the latest vitals come from the latest measurement, even after a new transcript or a late note', () => {
  const patient = previewPatients[0];
  const take = (id: string, when: number, session: string, sensors: object) => normalizeReading(patient.id, id,
    { captured_at: when, monitoring_session_id: session, sensors })!;
  const history = [
    take('a', 10, 'old', { pulse }), take('b', 20, 'new', { bp }),
    take('c', 21, 'new', { mlx: { values: { object_c: 37 } } }),
    take('d', 50, 'raw', { battery: { values: { voltage_v: 4.8 } }, pressure: { values: { raw: 123 } } }),
  ];
  const visits = buildVisits(patient.id, [], history, null, [
    { patientId: patient.id, id: 't', sessionId: 'voice', startedAt: 60, language: null, model: null,
      fullText: 'Private speech', segments: [] },
    { patientId: patient.id, id: 'u', sessionId: 'old', startedAt: 55, language: null, model: null, segments: [] },
  ], []);
  const report = { patient, preview: true, visits };
  const latest = reportForScope(report, 'latest');
  assert.deepEqual(latest.captures.map(c => c.capturedAt), [21, 20]);
  assert.deepEqual(reportForScope(report, 'full').captures.map(c => c.capturedAt), [21, 20, 10]);
  assert.ok(!latest.captures.some(c => c.calculated.some(v => v.key === 'shock_index')));
  assert.equal(latest.captures[0].measured[0].value, '98.6');
  assert.doesNotMatch(JSON.stringify(latest), /Private speech|model|waveforms|sample-reading|battery|raw|operator|contact/);
  assert.deepEqual(reportForScope({ ...report, visits: visits.slice(0, 1) }, 'latest').captures, []);
});
