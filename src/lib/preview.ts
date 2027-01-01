import type { Patient, Reading, Transcript } from './model';
import { normalizeCare, normalizeSession } from './patient-history.ts';

// Fictional, static preview fixtures. They never write to Firebase or appear as live readings.
const captured = Date.parse('2026-11-11T14:42:00Z');
const names = ['Demo Patient', 'Aanya Mehta', 'Arjun Rao', 'Meera Iyer',
  'Kabir Shah', 'Sara Thomas', 'Vihaan Nair', 'Zoya Khan'];
export const previewPatients: Patient[] = names.map((name, i) => ({
  id: `DEMO-${String(i+1).padStart(3, '0')}`, createdBy: i === 0 ? 'Sample registrar' : null, name, age: [32, 28, 46, 37, 54, 25, 41, 30][i],
  sex: i % 2 === 0 ? 'Male' : 'Female', registeredAt: captured - (i+1)*86400000,
  deviceId: i < 3 ? `DEMO-MODULE1-${i+1}` : null, ward: ['A', 'A', 'B', 'B', 'C', 'A', 'B', 'C'][i],
  bed: String(i+1).padStart(2, '0'), clinician: 'Sample clinician', contact: null, mobile: i === 0 ? '+1 202 555 0143' : null,
  notes: 'Fictional record for interface preview. Measurements and waveforms are sample data.',
}));
function makeWave(kind: 'pulse' | 'ecg') {
  const count = kind === 'ecg' ? 1000 : 200;
  // Slight deterministic beat-to-beat variation keeps the fictional trace and
  // short-term variability examples realistic; no clinical meaning is implied.
  const intervals = [.78, .82, .79, .84, .76, .81, .80, .83, .77, .80, .82, .78, .81];
  const beats = [-8.6];
  for (let i = 0; beats[beats.length - 1] < 0.2; i++) beats.push(beats[beats.length - 1] + intervals[i % intervals.length]);
  const pairs = Array.from({ length: count }, (_, i) => {
    const t = -8000 + i * 8000 / (count - 1);
    let value = 0;
    if (kind === 'pulse') {
      const beat = [...beats].reverse().find(beatTime => t / 1000 >= beatTime);
      const phase = beat === undefined ? 0 : (t / 1000 - beat) / .8;
      if (phase >= 0 && phase <= 1) value = Math.sin(phase * 2 * Math.PI) + .22 * Math.sin(phase * 4 * Math.PI);
    } else {
      for (const beat of beats) {
        const d = t / 1000 - beat;
        if (Math.abs(d) > .35) continue;
        value += 1.3 * Math.exp(-((d / .014) ** 2)) - .28 * Math.exp(-(((d - .03) / .025) ** 2))
          + .2 * Math.exp(-(((d - .24) / .08) ** 2));
      }
    }
    return [t, value];
  });
  return { times: pairs.map(pair => pair[0]), values: pairs.map(pair => pair[1]),
    unit: kind === 'ecg' ? 'mV at ADC' : 'relative amplitude', clear: false };
}
function makeReading(patientId: string): Reading | null {
  const index = previewPatients.findIndex(patient => patient.id === patientId);
  if (index < 0 || index > 4) return null;
  return {
    id: 'sample-reading-0', submissionId: 'sample-reading-0', recordingMode: 'submitted_snapshot', operator: 'Sample operator A', patientId, sessionId: `DEMO-SESSION-${index+1}`,
    deviceId: `DEMO-MODULE1-${index+1}`, capturedAt: captured-index*120000,
    receivedAt: captured+500, uploadedAt: captured+800,
    ...(index === 0 ? { units: { weight: 'kg', height: 'mm' } } : {}),
    sensors: {
      ...(index === 0 ? { gps: { status: 'fix', ageSeconds: 0.2, capturedAt: captured - 200,
        values: { latitude: 24, longitude: 85 } } } : {}),
      ...(index === 0 ? {
        bp: { status: 'Preview measurement', ageSeconds: 0.2, values: { systolic_mmhg: 116, diastolic_mmhg: 76 } },
        weight: { status: 'Preview measurement', ageSeconds: 0.2, values: { weight: 68 } },
        height: { status: 'Preview measurement', ageSeconds: 0.2, values: { height: 1700 } },
      } : {}),
      pulse: { status: 'Preview measurement', ageSeconds: .1,
        values: { heart_rate_bpm: 76+index*2, spo2_percent: 98.7-index*.2, quality_percent: 94 } },
      ecg: { status: 'Preview waveform', ageSeconds: .1,
        values: { heart_rate_bpm: 75+index*2, candidate_bpm: null, quality_percent: 90 } },
      mlx: { status: 'Preview measurement', ageSeconds: .3, values: { object_c: 33.8+index*.1, ambient_c: 28.4 } },
      dht: { status: 'Preview measurement', ageSeconds: 1.2, values: { temperature_c: 28.3, humidity_percent: 72.0 } },
      bmp: { status: 'Preview measurement', ageSeconds: .5, values: { pressure_hpa: 1017.6, temperature_c: 28.7 } },
    }, waveforms: { pulse: makeWave('pulse'), ecg: makeWave('ecg') },
  };
}
function makeHistory(patientId: string): Reading[] {
  const reading = previewReading(patientId);
  if (!reading) return [];
  const pulse = reading.sensors.pulse;
  if (!pulse) return [reading];
  const day = 86_400_000;
  const earlier: Reading = {
    ...reading, id: 'sample-reading-1', submissionId: 'sample-reading-1', sessionId: 'DEMO-EARLIER',
    operator: 'Sample operator B', capturedAt: reading.capturedAt! - day,
    receivedAt: reading.receivedAt! - day, uploadedAt: reading.uploadedAt! - day,
    sensors: {
      ...reading.sensors,
      ...(reading.sensors.gps && { gps: { status: 'no_fix', ageSeconds: null, values: {} } }),
      pulse: { ...pulse, values: { ...pulse.values, heart_rate_bpm: 78 } },
    },
  };
  return [reading, earlier];
}
function makeTranscripts(patientId: string): Transcript[] {
  const samples: Transcript[] = ['DEMO-001','DEMO-006'].includes(patientId) ? [{ id: 'sample-transcript', patientId,
    sessionId: patientId === 'DEMO-006' ? 'DEMO-SPEECH' : 'DEMO-SESSION-1', startedAt: captured-180000, language: 'English, বাংলা, हिन्दी',
    operator: 'Sample speech operator', model: 'Sample transcription', segments: [
      { startMs: 0, endMs: 3800, speakerId: 'Speaker 1', text: 'Please keep your hand relaxed while we take the readings.' },
      { startMs: 4600, endMs: 7400, speakerId: 'Speaker 2', text: 'Okay, I am ready.' },
      { startMs: 8100, endMs: 11600, speakerId: 'Speaker 1', text: 'ধন্যবাদ। धन्यवाद। Thank you.' },
    ] }] : [];
  for (const reading of previewHistory(patientId)) {
    if (samples.some(t => t.sessionId === reading.sessionId)) continue;
    const earlier = reading.sessionId === 'DEMO-EARLIER';
    samples.push({
      id: 'sample-speech-' + reading.id, patientId, sessionId: reading.sessionId,
      startedAt: reading.capturedAt! - 60_000, language: 'English',
      operator: reading.operator, model: 'Sample transcription', segments: [
        { startMs: 0, endMs: 3300, speakerId: 'Speaker 1', text: earlier
          ? 'Is this your first visit to the screening centre?' : 'Are you comfortable starting the checkup?' },
        { startMs: 3900, endMs: 6600, speakerId: 'Speaker 2', text: earlier
          ? 'Yes, I came in this morning.' : 'Yes, we can start now.' },
      ],
    });
  }
  return samples;
}

// Build fictional signals once. The live directory never synthesizes a waveform for a cloud record.
const readings = new Map(previewPatients.map(p => [p.id, makeReading(p.id)]));
const single = readings.get('DEMO-005');
if (single) { single.sensors = { mlx: single.sensors.mlx }; single.waveforms = {}; }
export const previewReading = (id: string) => readings.get(id) ?? null;
const histories = new Map(previewPatients.map(p => [p.id, makeHistory(p.id)]));
export const previewHistory = (id: string) => histories.get(id) ?? [];
const transcripts = new Map(previewPatients.map(p => [p.id, makeTranscripts(p.id)]));
export const previewTranscripts = (id: string) => transcripts.get(id) ?? [];
const sampleCare = [
  ['checkup','Routine monitoring visit and review of recorded symptoms.'],
  ['recommended','A follow-up measurement was recommended by the reviewing clinician.'],
  ['not_recommended','An additional measurement during this visit was not recommended.'],
  ['ai_suggestion','Review the prior reading alongside the operator’s recorded observations.'],
  ['treatment_done','The clinician documented completion of the scheduled dressing change.'],
  ['treatment_not_done','The planned second dressing was deferred until follow-up.'],
].map(([category, text], i) => normalizeCare('DEMO-001', 'sample-care-' + i, {
  category, text, captured_at: captured + i * 1000, monitoring_session_id: 'DEMO-SESSION-1',
  recorded_by: category === 'ai_suggestion' ? null : 'Sample clinician', model: category === 'ai_suggestion' ? 'Demo model' : null,
  review_status: category === 'ai_suggestion' ? 'Awaiting clinician review' : null,
  source_refs: category === 'ai_suggestion' ? ['sample-reading-0', 'sample-transcript'] : [],
})!);
export const previewCare = (id: string) => id === 'DEMO-001' ? sampleCare : [];
const sampleSessions = [normalizeSession('DEMO-001', 'DEMO-SESSION-1', {
  started_at: captured - 300000, ended_at: captured + 600000, device_id: 'DEMO-MODULE1-1',
})!];
export const previewSessions = (id: string) => id === 'DEMO-001' ? sampleSessions : [];
