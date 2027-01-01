import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePatient, normalizeReading, normalizeTranscript } from '../src/lib/model.ts';
import { buildVisits, captureLocation, deriveVitals, derivedVitalRows, measurementRows, normalizeCare, normalizeSession, hasMeasurements, reportForScope, storedDerivedVitals, stressFromVariability } from '../src/lib/patient-history.ts';
import { hasTranscriptText, recordTitle, visitTitle } from '../src/lib/patient-history.ts';
import { previewCare, previewHistory, previewPatients, previewReading, previewSessions, previewTranscripts } from '../src/lib/preview.ts';
import { traceGeometry } from '../src/lib/trace.ts';
import { validatePatientInput } from '../src/lib/patient-profile.ts';

test('every fictional visit has patient- and session-matched text, including speech-only visits', () => {
  for (const { id } of previewPatients) {
    const visits = buildVisits(id, previewSessions(id), previewHistory(id), previewReading(id), previewTranscripts(id), previewCare(id));
    if (id === 'DEMO-001') assert.equal(visits.length, 2);
    if (id === 'DEMO-006') assert.equal(visits[0].readings.length, 0);
    if (id === 'DEMO-008') assert.equal(visits.length, 0);
    for (const visit of visits) {
      assert.ok(hasTranscriptText(visit));
      assert.ok(visit.transcripts.every(t => t.sessionId === visit.id && t.patientId === id));
    }
  }
});
test('late transcripts stay with their own visit, ordered by capture and segment time', () => {
  const speech = (patient: string, session: string | null, start: number) => normalizeTranscript(patient, 't' + start, {
    monitoring_session_id: session, started_at: start, uploaded_at: 5000 - start, segments: [
      {start_ms: 500, end_ms: 800, text: 'second'}, {start_ms: 0, end_ms: 400, text: 'first'},
    ],
  })!;
  const visits = buildVisits('a', [normalizeSession('a', 'missing', { started_at: 5 })!], [], null,
    [speech('a','voice',200), speech('b','missing',100), speech('a','voice',10), speech('a',null,50)], []);
  assert.equal(visits.length,3);
  assert.deepEqual(visits[0].transcripts.map(t => t.startedAt), [10,200]);
  assert.deepEqual(visits[0].transcripts[0].segments.map(s => s.text), ['first','second']);
  assert.equal(visitTitle(visits[1]), 'Session unrecorded');
  assert.equal(hasTranscriptText(visits[2]), false);
  assert.equal(visits[2].transcripts.length, 0);
});
test('record page labels distinguish a transcript search from the full visit timeline', () => {
  assert.equal(recordTitle('history'), 'Visit history');
  assert.equal(recordTitle('transcripts'), 'Transcripts');
  assert.equal(recordTitle('overview'), 'Latest readings');
  assert.equal(recordTitle('unknown'), 'Patient profile');
});
test('capture location and operator belong to the original recording, including a measured zero', () => {
  const gps = { status:'fix', age_seconds:0.2, captured_at:9800, values:{latitude:0,longitude:-4} };
  const reading = (data: unknown) => normalizeReading('a','r',{timestamp:10000,operator:'Measuring operator',module1:{gps:data}})!;
  assert.match(captureLocation(reading(gps)), /0\.000000° N, 4\.000000° W/);
  assert.equal(reading(gps).operator, 'Measuring operator');
  assert.equal(captureLocation(reading({...gps,status:'no_fix'})), 'No GPS fix');
  assert.equal(captureLocation(reading({...gps,age_seconds:4})), 'No fresh GPS fix at capture');
  assert.equal(captureLocation(reading({...gps,values:{latitude:91,longitude:5}})), 'GPS fix unavailable');
  assert.equal(captureLocation(normalizeReading('a','old',{})!), 'Not recorded');
});

test('complete report retains old, partial, unassigned and transcript-only visits', () => {
  const history = Array.from({ length: 57 }, (_,i) => normalizeReading('a','id-' + i,{
    patient_id:'a', reading_id:'id-' + i, monitoring_session_id:'s', timestamp:1000+i,
    sensors:{mlx:{values:{object_c:i === 0 ? null : i},status:'bench'}},
  })!);
  const latest = { ...history[56],id:'latest' };
  const speech = normalizeTranscript('a','speech',{monitoring_session_id:'voice',segments:[{text:'বাংলা हिन्दी',start_ms:0,end_ms:3000}]})!;
  const note = normalizeCare('a','pending',{category:'treatment_not_done',text:'Deferred'})!;
  const visits = buildVisits('a', [], history, latest, [speech], [note]);
  assert.equal(visits.length,3);
  assert.equal(visits.find(v => v.id === 's')?.readings.length,57);
  assert.equal(visits.find(v => v.id === 'voice')?.transcripts[0].segments[0].text,'বাংলা हिन्दी');
  assert.equal(visits.find(v => v.id === null)?.care[0].category,'treatment_not_done');
  assert.equal(hasMeasurements(history[0]),false);
  assert.equal(measurementRows(history[0])[0].value,'Unavailable');
});
test('scale units, source time, raw pressure and the provisional rate retain their meaning', () => {
  const r = normalizeReading('a','r',{module3:{weight:{value:0,unit:'kg',status:'ready',observed_at:12345},height:{value:null,status:'needs_mount',unit:'mm'}},
    module1:{pressure:{values:{raw:0},status:'Raw bench counts only'}},sensors:{ecg:{values:{candidate_bpm:50},status:'Noisy'}}})!;
  const rows=measurementRows(r);
  assert.equal(rows.find(v=>v.label==='Weight')?.value,'0');
  assert.equal(rows.find(v=>v.label==='Weight')?.unit,'kg');
  assert.equal(rows.find(v=>v.label==='Height')?.value,'Unavailable');
  assert.equal(rows.find(v=>v.label==='Raw pressure counts')?.value,'0');
  assert.equal(r.sensors.weight?.capturedAt,12345);
  assert.ok(rows.find(v=>v.label.includes('unreliable')));
});
test('an invalid sample breaks a trace even inside the normal inter-sample interval', () => {
  const r=normalizeReading('a','r',{waveforms:{ecg:{time_offset_ms:[-48,-40,-32,-24,-16],values:[1,2,null,4,5]}}})!;
  assert.equal((traceGeometry(r.waveforms.ecg,'ecg')!.path.match(/M/g)??[]).length,2);
  const dropped = { times:[-64,-56,-48,-40,-24,-16,-8,0], values:[1,2,1,2,1,2,1,2], unit:'mV', clear:false };
  assert.equal((traceGeometry(dropped,'ecg')!.path.match(/M/g)??[]).length,2);
});
test('patient and session references stay scoped and an old tab note appears once', () => {
  assert.equal(normalizeCare('a','c',{patient_id:'b',text:'invalid'}),null);
  assert.equal(normalizeSession('a','s',{monitoring_session_id:'other'}),null);
  const capture=normalizeReading('a','c',{monitoring_session_id:'s',module2:{kind:'note',data:{text:'Operator note'}}})!;
  const canonical=normalizeCare('a','c',{monitoring_session_id:'s',category:'note',text:'Operator note'})!;
  for (const entries of [[],[canonical]]) {
    const [v]=buildVisits('a',[],[capture],null,[],entries);
    assert.equal(v.care.length,1); assert.equal(v.readings.length,0);
  }
});
test('body temperature is shown in Fahrenheit while captures keep Celsius', () => {
  const r=normalizeReading('a','r',{sensors:{mlx:{values:{object_c:37,ambient_c:25},status:'ready'}}})!;
  const rows=measurementRows(r);
  assert.equal(rows.find(v=>v.label==='Body temperature')?.value,'98.6');
  assert.equal(rows.find(v=>v.label==='Body temperature')?.unit,'°F');
  assert.equal(rows.find(v=>v.label==='Ambient temperature')?.value,'25');
  assert.equal(rows.find(v=>v.label==='Ambient temperature')?.unit,'°C');
  assert.equal(r.sensors.mlx!.values.object_c,37);
});
test('mobile registration stores digits as text and prior profiles remain readable', () => {
  assert.equal(validatePatientInput({name:'Sample',age:20,sex:'Other',mobile_number:' +1 (202) 555-0143 '}).mobile_number,'+12025550143');
  assert.throws(()=>validatePatientInput({name:'Sample',age:20,sex:'Other',mobile_number:'123 abc'}));
  assert.equal(normalizePatient('a',{profile_details:{contact:'Reception'}}).mobile,null);
  assert.equal(normalizePatient('a',{profile_details:{photo_url:'javascript:alert(1)'}}).photo,null);
});
test('derived vitals compute BMI and BSA from the same capture with unit conversion', () => {
  const r = normalizeReading('a','r',{module3:{
    weight:{value:70,unit:'kg',status:'ready'},
    height:{value:1700,unit:'mm',status:'ready'},
  }})!;
  const derived = deriveVitals(r, 30);
  assert.ok(Math.abs(derived.bmi! - 24.22) < 0.01);
  assert.equal(derived.bmiCategory, 'Normal weight');
  assert.ok(Math.abs(derived.bsaM2! - 1.82) < 0.01);
  const rows = derivedVitalRows(r, 30);
  assert.equal(rows.find(row => row.key === 'bmi')?.value, '24.2');
  assert.equal(rows.find(row => row.key === 'bsa')?.value, '1.82');
  assert.equal(rows.find(row => row.key === 'bmi')?.reference, '18.5 to under 25 kg/m²');
  const converted = normalizeReading('a','r2',{module3:{
    weight:{value:154.3236,unit:'lb',status:'ready'},
    height:{value:170,unit:'cm',status:'ready'},
  }})!;
  const convertedDerived = deriveVitals(converted, 30);
  assert.ok(Math.abs(convertedDerived.bmi! - 24.22) < 0.01);
  assert.ok(Math.abs(convertedDerived.bsaM2! - 1.82) < 0.01);
});
test('derived vitals stay unavailable when inputs are missing or non-positive and skip adult BMI classification for minors', () => {
  const missing = normalizeReading('a','missing',{module3:{
    weight:{value:0,unit:'kg',status:'ready'},
    height:{value:null,unit:'mm',status:'needs_mount'},
  }})!;
  assert.equal(deriveVitals(missing, 30).bmi, null);
  assert.equal(deriveVitals(missing, 30).bsaM2, null);
  assert.deepEqual(derivedVitalRows(missing, 30), []);
  const child = normalizeReading('a','child',{module3:{
    weight:{value:35,unit:'kg',status:'ready'},
    height:{value:1400,unit:'mm',status:'ready'},
  }})!;
  assert.equal(deriveVitals(child, 12).bmiCategory, null);
  assert.equal(deriveVitals(child, null).bmiCategory, null);
  assert.match(derivedVitalRows(child, 12)[0].reference, /children/);
  assert.match(derivedVitalRows(child, null)[0].reference, /Age needed/);
  const unsupported = normalizeReading('a','unsupported',{module3:{
    weight:{value:70,unit:'unknown',status:'ready'},
    height:{value:1700,unit:'mm',status:'ready'},
  }})!;
  assert.equal(deriveVitals(unsupported, 30).bmi, null);
  const implausible = normalizeReading('a','implausible',{module3:{
    weight:{value:600,unit:'kg',status:'ready'},
    height:{value:180,unit:'cm',status:'ready'},
  }})!;
  assert.equal(deriveVitals(implausible, 30).bmi, null);
  assert.equal(deriveVitals(implausible, 30).bsaM2, null);
});
test('reports include only vital signs from the newest measured visit or all measured visits', () => {
  const visits = buildVisits('DEMO-001', previewSessions('DEMO-001'), previewHistory('DEMO-001'), previewReading('DEMO-001'),
    previewTranscripts('DEMO-001'), previewCare('DEMO-001'));
  assert.equal(visits.length, 2);
  const report = { patient: previewPatients[0], visits, preview: true,
    profileChanges: [{ id: 'change', at: 1, operator: null, fields: ['name'] }],
    pastPortraits: [{ url: '/portrait', label: 'Previous portrait', at: null }] };
  const full = reportForScope(report, 'full'), latest = reportForScope(report, 'latest');
  assert.equal(full.captures.length, 2);
  assert.equal(latest.captures.length, 1);
  assert.equal(latest.captures[0].capturedAt, visits[0].readings[0].capturedAt);
  assert.deepEqual(Object.keys(full.patient).sort(), ['age', 'displayId', 'id', 'name', 'sex']);
  for (const exported of [full, latest]) {
    assert.doesNotMatch(JSON.stringify(exported), /transcript|speaker|history|profileChanges|portrait|device|operator|mobile|care|note text|waveform|gps|pressure_hpa|ambient|battery/i);
  }
  const rows = derivedVitalRows(previewReading('DEMO-001')!, 32);
  assert.deepEqual(rows.map(row => row.key), ['bmi', 'bsa', 'pulse_pressure', 'map', 'pulse_interval', 'shock_index', 'hrv_rmssd', 'hrv_sdnn', 'stress']);
});
test('short-term HRV and screening stress are derived from the same capture ECG waveform', () => {
  const r = previewReading('DEMO-001')!;
  const derived = deriveVitals(r, 32);
  assert.equal(derived.hrv?.source, 'ecg');
  assert.equal(derived.hrv?.intervals, 9);
  assert.equal(derived.hrv?.fromStored, false);
  assert.ok(Math.abs(derived.hrv!.rmssdMs - 47) < 2, String(derived.hrv?.rmssdMs));
  assert.ok(Math.abs(derived.hrv!.sdnnMs - 25) < 2, String(derived.hrv?.sdnnMs));
  assert.equal(derived.hrv?.stressScore, 33);
  assert.equal(derived.hrv?.stressCategory, 'Low');
  assert.ok(Math.abs((derived.hrv?.meanRateBpm ?? 0) - 74) < 2);
  const rows = derivedVitalRows(r, 32);
  const rmssd = rows.find(row => row.key === 'hrv_rmssd')!;
  const sdnn = rows.find(row => row.key === 'hrv_sdnn')!;
  const stress = rows.find(row => row.key === 'stress')!;
  assert.match(rmssd.note, /RMSSD from 8 seconds of ECG/);
  assert.match(sdnn.note, /SDNN from 8 seconds of ECG/);
  assert.match(stress.reference, /No validated medical range/);
  assert.equal(stress.value, '33');
  // No synthetic trace is silently turned into a clinical HRV report when stale.
  const stale = derivedVitalRows(r, 32, { weight: false, height: false, ecg: false, pulse: false, bp: false });
  assert.deepEqual(stale, []);
});
test('optical pulse waveform provides a labelled fallback source when ECG is unavailable', () => {
  const r = previewReading('DEMO-002')!;
  const pulseOnly = { ...r, waveforms: { pulse: r.waveforms.pulse } };
  const derived = deriveVitals(pulseOnly, 28);
  assert.equal(derived.hrv?.source, 'pulse');
  assert.ok((derived.hrv?.intervals ?? 0) >= 5);
  const rows = derivedVitalRows(pulseOnly, 28);
  const rmssd = rows.find(row => row.key === 'hrv_rmssd')!;
  const stress = rows.find(row => row.key === 'stress')!;
  assert.match(rmssd.note, /8 seconds of finger pulse/);
  assert.match(stress.note, /finger pulse timing/);
});
test('waveform HRV rejects low signal quality, regular high-rate traces and missing samples', () => {
  const r = previewReading('DEMO-001')!;
  const lowQuality = { ...r, sensors: { ...r.sensors, ecg: { ...r.sensors.ecg!, values: { ...r.sensors.ecg!.values, quality_percent: 20 } } }, waveforms: { ecg: r.waveforms.ecg } };
  assert.equal(deriveVitals(lowQuality, 32).hrv, null);
  const noisy = Array.from({ length: 1000 }, (_, i) => [-8000 + i * 8, Math.sin(i / 90) * 0.001]);
  const fast = { ...r, sensors: { ecg: { status: 'Test', ageSeconds: 0, values: {} } }, waveforms: {
    ecg: { times: noisy.map(pair => pair[0]), values: noisy.map(pair => pair[1]), unit: 'mV', clear: false },
  } };
  assert.equal(deriveVitals(fast, 32).hrv, null);
  const empty = { ...r, sensors: { ecg: { status: 'Test', ageSeconds: 0, values: {} } }, waveforms: {} };
  assert.equal(deriveVitals(empty, 32).hrv, null);
  const loaded = normalizeReading('a', 'loaded', {
    timestamp: 1000,
    module3: { weight: { value: 70, unit: 'kg', status: 'ready' }, height: { value: 1700, unit: 'mm', status: 'ready' } },
    derived_vitals: {
      schema_version: 1, formula_version: 1, bmi_kg_m2: 14.2, bsa_m2: 1.75,
      hrv_rmssd_ms: 41.3, hrv_sdnn_ms: 28.4, hrv_mean_rate_bpm: 72.5,
      hrv_source: 'ecg', hrv_intervals: 8, stress_score: 46, stress_category: 'Moderate', hrv_window_seconds: 8,
    },
  })!;
  const stored = deriveVitals(loaded, 30);
  assert.equal(stored.weightKg, 70);
  assert.ok(Math.abs(stored.bmi! - 24.22) < 0.01, 'raw same-capture inputs take precedence over stored BMI');
  assert.equal(stored.hrv?.fromStored, true);
  assert.equal(stored.hrv?.stressScore, 46);
  assert.equal(stored.hrv?.stressCategory, 'Moderate');
  const notes = derivedVitalRows(loaded, 30);
  assert.equal(notes.find(row => row.key === 'hrv_rmssd')!.value, '41');
  assert.equal(notes.find(row => row.key === 'stress')!.value, '46');
  assert.equal(deriveVitals(loaded, 30, { ecg: false }).hrv, null, 'a stale stored source is not shown as fresh');
  assert.equal(derivedVitalRows(loaded, 30, { ecg: false }).find(row => row.key === 'stress'), undefined);
});
test('stored derived_vitals rejects out-of-range values and can supply BMI/BSA when raw inputs are absent', () => {
  const invalid = normalizeReading('a', 'bad', {
    derived_vitals: { bmi_kg_m2: 900, bsa_m2: -1, hrv_rmssd_ms: 5000, hrv_sdnn_ms: 40, hrv_source: 'ecg', hrv_intervals: 2, stress_score: 130 },
  })!;
  assert.deepEqual(invalid.derivedVitals, { hrv_sdnn_ms: 40, hrv_source: 'ecg' });
  assert.equal(deriveVitals(invalid, 30).hrv, null);
  const storedOnly = normalizeReading('a', 'stored', {
    derived_vitals: { bmi_kg_m2: 22.4, bsa_m2: 1.76, hrv_rmssd_ms: 36, hrv_sdnn_ms: 31, hrv_mean_rate_bpm: 71, hrv_source: 'pulse', hrv_intervals: 7, stress_score: 58, stress_category: 'Moderate', hrv_window_seconds: 8 },
  })!;
  const derived = deriveVitals(storedOnly, 34);
  assert.equal(derived.bmi, 22.4);
  assert.equal(derived.bsaM2, 1.76);
  assert.equal(derived.hrv?.source, 'pulse');
  assert.equal(derived.hrv?.fromStored, true);
  assert.equal(derived.hrv?.stressCategory, 'Moderate');
  assert.equal(derivedVitalRows(storedOnly, 34, { weight: false, height: false }).length, 3);
  assert.equal(storedDerivedVitals(previewReading('DEMO-001')!)?.hrv_source, 'ecg');
});
test('stress heuristic maps relative variability monotonically to labelled screening bands', () => {
  assert.equal(stressFromVariability(0, 800)?.score, 100);
  assert.equal(stressFromVariability(0, 800)?.category, 'High');
  assert.equal(stressFromVariability(64, 800)?.score, 0);
  assert.equal(stressFromVariability(64, 800)?.category, 'Low');
  assert.equal(stressFromVariability(38, 800)?.score, 50);
  assert.equal(stressFromVariability(38, 800)?.category, 'Moderate');
  assert.equal(stressFromVariability(-1, 800), null);
  assert.equal(stressFromVariability(40, 0), null);
  const stored = storedDerivedVitals(previewReading('DEMO-001')!)!;
  assert.equal(stored.schema_version, 2);
  assert.equal(stored.formula_version, 2);
  assert.equal(stored.hrv_source, 'ecg');
  assert.equal(stored.stress_score, 33);
  assert.equal(stored.bmi_kg_m2, 23.53);
  assert.equal(stored.bsa_m2, 1.79);
});
