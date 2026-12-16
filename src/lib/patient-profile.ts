export const PATIENT_SEXES = ['Female', 'Male', 'Other', 'Prefer not to say'] as const;
// Separate registrar namespace; Module 1 v2 uses its XBee address suffix.
export const WEBSITE_REGISTRAR = '57454201';
export type PatientInput = { name: string; age: number; sex: string; mobile_number?: string; created_by?: string };
export type PatientProfile = PatientInput & {
  patient_id: string; patient_code: string; patient_uuid: string;
  created_at: string; age_recorded_at: string;
};

export function patientName(name: string) {
  if (typeof name !== 'string' || Array.from(name).some(character => character.charCodeAt(0) < 32)
    || Array.from(name.trim()).length < 1 || Array.from(name.trim()).length > 80)
    throw new Error('Enter a patient name between 1 and 80 characters.');
  return name.trim();
}
export function patientAge(age: number) {
  if (!Number.isInteger(age) || age < 0 || age > 130)
    throw new Error('Age must be a whole number from 0 to 130.');
  return age;
}
export function patientSex(value: string) {
  if (!PATIENT_SEXES.some(sex => sex === value)) throw new Error('Choose a sex option.');
  return value;
}
export function operatorName(value: string) {
  const name = value.trim();
  if (!name || Array.from(name).length > 80 || Array.from(value).some(c => c.charCodeAt(0) < 32))
    throw Error('Enter an operator name of up to 80 characters.');
  return name;
}
export function mobileNumber(value: string) {
  const mobile = value.trim().replace(/[\s()-]/g, '');
  if (!/^\+?[0-9]{7,15}$/.test(mobile))
    throw new Error('Enter a mobile number with 7 to 15 digits, including the country code if available.');
  return mobile;
}
export function validatePatientInput(input: PatientInput): PatientInput {
  return { name: patientName(input.name), age: patientAge(input.age), sex: patientSex(input.sex),
    ...(input.mobile_number === undefined ? {} : { mobile_number: mobileNumber(input.mobile_number) }),
    ...(input.created_by === undefined ? {} : { created_by: operatorName(input.created_by) }) };
}
export type PatientDraft = { name: string; age: number | null; sex: string; mobile: string };
// Compare the values the editor saw with the stored values so a concurrent
// change is reported instead of overwritten. The storage field for mobile is
// `mobile_number`; the other names match the profile document.
export function profileEdits(seen: PatientDraft, current: PatientDraft, draft: PatientDraft) {
  const patch: Record<string, string | number | null> = {},
    fields: string[] = [];
  for (const name of ['name', 'age', 'sex', 'mobile'] as const) {
    if (draft[name] === seen[name] || draft[name] === current[name]) continue;
    if (seen[name] !== current[name]) return { conflict: name, patch, fields };
    const prop = name === 'mobile' ? 'mobile_number' : name;
    fields.push(prop);
    patch['profile_edits.' + prop] = draft[name];
  }
  return { conflict: null, patch, fields };
}

export function registrationPrefix(now: Date): string {
  if (!Number.isFinite(now.getTime())) throw new Error('Registration time is unavailable.');
  const indiaDate = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10).replaceAll('-', '');
  return `IMM-${indiaDate}-${WEBSITE_REGISTRAR}`;
}

export function createPatientProfile(input: PatientInput, sequence: number, now: Date): PatientProfile {
  const values = validatePatientInput(input);
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 999_999_999)
    throw new Error('The patient registration counter is unavailable.');
  const code = `${registrationPrefix(now)}-${String(sequence).padStart(5, '0')}`;
  const created = now.toISOString();
  return { ...values, patient_id: code, patient_code: code, patient_uuid: crypto.randomUUID(),
    created_at: created, age_recorded_at: created };
}
