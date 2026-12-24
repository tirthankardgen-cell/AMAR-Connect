import type { Patient, Reading } from './model.ts';
import type { PatientReport } from './patient-history.ts';
export type DirectoryRow = { patient: Patient; latest: Reading | null };
export type RecordView = { report: PatientReport; canExport: boolean; canUploadPortrait?: boolean };
