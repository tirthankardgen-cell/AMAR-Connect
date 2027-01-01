#!/usr/bin/env node
// Backfill `derived_vitals` on existing Firestore readings and monitoring/latest
// documents from each capture's own measurements and eight-second waveforms.
// Safe to rerun: unchanged documents are skipped. Never logs patient data.
//
// Usage (from AMAR-Connect):
//   node scripts/backfill-derived-vitals.mjs --credentials PATH.json --dry-run
//   node scripts/backfill-derived-vitals.mjs --credentials PATH.json --backup PATH.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { applicationDefault, cert, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { normalizeReading } from '../src/lib/model.ts';
import { storedDerivedVitals } from '../src/lib/derived-vitals.ts';

function parseArgs(argv) {
  const options = { dryRun: false, credentials: '', project: '', database: '(default)', backup: '', only: '' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--credentials') options.credentials = argv[++i] || '';
    else if (arg === '--project') options.project = argv[++i] || '';
    else if (arg === '--database') options.database = argv[++i] || '';
    else if (arg === '--backup') options.backup = argv[++i] || '';
    else if (arg === '--only') options.only = argv[++i] || '';
    else throw new Error('Unknown argument: ' + arg);
  }
  if (options.only && !['readings', 'latest'].includes(options.only)) {
    throw new Error('--only must be readings or latest');
  }
  return options;
}

function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

const options = parseArgs(process.argv.slice(2));
const credentialPath = options.credentials || process.env.GOOGLE_APPLICATION_CREDENTIALS || '';
let account = null;
if (credentialPath) {
  const raw = JSON.parse(readFileSync(resolve(credentialPath), 'utf8'));
  if (!raw.private_key || !raw.client_email) throw new Error('Credential file is not a service account JSON');
  account = raw;
}
const projectId = options.project || account?.project_id || process.env.GOOGLE_CLOUD_PROJECT || '';
if (!projectId) throw new Error('Provide --credentials PATH.json or --project');
const app = initializeApp({
  credential: account ? cert(account) : applicationDefault(),
  projectId,
}, 'backfill-derived-vitals');
const db = getFirestore(app, options.database);

const stats = {
  mode: options.dryRun ? 'dry-run' : 'apply',
  projectId,
  database: options.database,
  patients: 0,
  readings: { scanned: 0, current: 0, wouldUpdate: 0, missingDerived: 0, updated: 0, errors: 0 },
  latest: { scanned: 0, current: 0, wouldUpdate: 0, missingDerived: 0, updated: 0, errors: 0 },
};
const pending = [];

function plan(patientId, doc, raw) {
  const reading = normalizeReading(patientId, doc.id, raw);
  if (!reading) throw new Error('Patient association mismatch');
  const fresh = { ...reading };
  delete fresh.derivedVitals;
  const derived = storedDerivedVitals(fresh);
  const existing = raw.derived_vitals;
  if (!derived) return { action: existing === undefined ? 'missing' : 'current' };
  if (existing !== undefined && canonical(existing) === canonical(derived)) return { action: 'current' };
  return { action: 'update', derived, before: existing === undefined ? null : existing };
}

function consider(patientId, kind, doc, ref) {
  stats[kind].scanned++;
  const raw = doc.data() || {};
  try {
    const planned = plan(patientId, doc, raw);
    if (planned.action === 'missing') stats[kind].missingDerived++;
    else if (planned.action === 'current') stats[kind].current++;
    else if (planned.action === 'update') {
      stats[kind].wouldUpdate++;
      pending.push({ kind, ref, updateTime: doc.updateTime, derived: planned.derived, before: planned.before });
    }
  } catch {
    stats[kind].errors++;
    console.error(`Could not calculate ${kind} document ${stats[kind].scanned}.`);
  }
}

const patients = await db.collection('patients').select().get();
for (const patient of patients.docs) {
  stats.patients++;
  if (options.only !== 'latest') {
    const readings = await patient.ref.collection('readings').get();
    for (const doc of readings.docs) consider(patient.id, 'readings', doc, doc.ref);
  }
  if (options.only !== 'readings') {
    const latest = await patient.ref.collection('monitoring').doc('latest').get();
    if (latest.exists) consider(patient.id, 'latest', latest, latest.ref);
  }
}

if (!options.dryRun && options.backup && pending.length) {
  const target = resolve(options.backup);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify({
    generated_at: new Date().toISOString(),
    project_id: projectId,
    database: options.database,
    documents: pending.map(item => ({ path: item.ref.path, before: item.before, after: item.derived })),
  }, null, 2), { flag: 'wx', mode: 0o600 });
}

if (!options.dryRun) {
  for (const [index, item] of pending.entries()) {
    try {
      // Replace just this map, never recreate a deleted capture or apply an
      // earlier patient's result to a newer monitoring/latest snapshot.
      await item.ref.update({ derived_vitals: item.derived }, { lastUpdateTime: item.updateTime });
      stats[item.kind].updated++;
    } catch {
      stats[item.kind].errors++;
      console.error(`Could not update ${item.kind} document ${index + 1}. Recheck with --dry-run.`);
    }
  }
}
const failed = stats.readings.errors + stats.latest.errors;
console.log(JSON.stringify(stats, null, 2));
if (failed) process.exitCode = 1;
