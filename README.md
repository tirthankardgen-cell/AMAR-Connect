# AMAR Connect

AMAR Connect is the web platform for **AMAR — Automated Medical Assessment & Recording**. AMAR Clinical serves clinicians, AMAR Centre serves hospital and screening centre operators, and AMAR Command serves the central administrator. Government departments can find the project contact through AMAR Public Health while department reporting is planned.

The website bundles its artwork. From this checkout, `node scripts/generate-brand-assets.mjs` rebuilds the wordmark, ECG lockup, sharing card and app icons from the three brand source PNGs in the parent workspace at [`../docs/planning/ui/README.md`](../docs/planning/ui/README.md). A standalone checkout can pass the directory containing those originals as the script argument. The home page shows the Module 2 interface rendered locally at 1024 × 600.

The public home introduces offline field screening. Visitors can explore the fictional demo. Invited doctors, administrators and device operators enter their own workspaces through staff sign-in. [Doctor profile creation and staff setup](docs/STAFF_ACCESS.md)

The clinical patient directory is a continuous, searchable list of every registered patient for active doctors and the super admin. Open a patient and use the left panel to switch between **Patient profile**, **Latest readings**, **Visit history** and **Transcription**. The record header offers **Edit** for the name, age, sex or mobile number and **Delete** after typing the patient ID. Both are audited and available to active doctors and the super admin. The profile shows the patient's mobile number. Visit history groups measurements, ECG and optical waveforms, clinician decisions, AI suggestions, treatment outcomes and available prescription or injury images by visit. A doctor reads the whole record; an authorization narrows sections or visits only when the administrator records a limited grant, and export always needs the grant's export permission. The super admin reviews the whole record for oversight. Transcription shows the original speaker-labelled text. With complete export permission, **Download full PDF** on any view exports the whole record, including capture-time graphs and a machine-readable attachment. See the [patient history and Firestore contract](docs/PATIENT_HISTORY.md).

In the complete AMAR workspace, the
[master project plan](../docs/planning/AMAR_MASTER_PROJECT_DOCUMENT_v2.md) governs the
whole project. The [bundled two-phase document](docs/PROJECT_UPGRADE_PLAN.md)
is a dated website implementation snapshot. The wider master document and Pi
components are distributed separately from this standalone website repository.

## Run locally

Use Node.js **26.x**. The verified Windows runtime is **26.13.1**.

```sh
npm ci
npm run dev
```

Open <http://127.0.0.1:3000>. On this laptop, a verified portable Node runtime is
available inside the ignored `.tools` folder:

```powershell
./scripts/with-node.ps1 npm run dev
```

Open `/demo` for the fictional patient directory. Public pages and the demo work without Firebase. Staff sessions, administration, clinical reads and operator intake run through the Next.js server. The staff guide includes the emulator environment and first-admin command. [Staff access](docs/STAFF_ACCESS.md)

## Verified stack

| Component | Version |
|---|---|
| Next.js | 16.4.6 |
| React / React DOM | 19.3.1 |
| Tailwind CSS / PostCSS plugin | 4.3.5 |
| Firebase web SDK / Admin SDK | 13.2.0 / 14.6.0 |
| Node.js | 26.13.1 locally; 26.x on Vercel |
| TypeScript compiler | 7.0.2 |

Versions were checked directly against the npm registry and official Node/Vercel
sources on 11 November 2026; evidence is in `docs/version-audit.json`.
TypeScript 7 runs alongside the official `@typescript/typescript6` compatibility
API, which the current Next.js ESLint tooling requires. This follows the
[TypeScript migration guidance](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6-0).

Sources: [Next.js](https://registry.npmjs.org/next/latest),
[React](https://registry.npmjs.org/react/latest),
[Tailwind](https://registry.npmjs.org/tailwindcss/latest),
[Firebase](https://registry.npmjs.org/firebase/latest),
[Node releases](https://nodejs.org/dist/index.json), and
[Vercel Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions).

## Doctor profiles and patient access

A super admin registers a clinic and issues a personal invitation. The doctor verifies their work email and second factor and creates a profile with their full name, specialty, registration number and registration authority. Clinical access requires administrator verification and a current patient grant. Staff can update their own profile. Editing a doctor's professional details returns it to review. [Step-by-step staff guide](docs/STAFF_ACCESS.md)

Doctors review granted patient records. The PDF action appears when consent includes export of the complete record. Operators use **Intake and devices** to register patients, correct intake details and upload authorized images. Device-captured vitals retain their own recording operator and GPS fix. Partial visits, including a transcript alone, keep their original history. [Patient record and report contract](docs/PATIENT_HISTORY.md)

## Vercel and Firebase

The standalone repository root is the Vercel project root. The public home, product pages and fictional demo are separate from protected routes under `/dashboard`. Private pages use generic metadata. Older patient bookmarks pass through staff sign-in and preserve the selected view.

Production and staging share Firebase project `immortals-3`. Production uses the original database, bucket and staff sign-in directory. The protected pilot branch uses the `staff-staging` database, a dedicated bucket, an Identity Platform tenant and separate service accounts. The public demo uses bundled fictional records. [Environment settings, administrator sign-in and release commands](docs/STAFF_ACCESS.md#hosted-pilot-and-cutover)

[Website repository](https://github.com/tirthankardgen-cell/AMAR-Connect) · [AMAR Connect production website](https://amar-connect.vercel.app/)

## Validation

```sh
npm run check
npm run test:rules
```

This runs ESLint, strict TypeScript checking, meaningful Node tests for patient
association/freshness/signal distinctions/waveform gaps, and a production build.
Browser QA covers the continuous directory, search, the grid view, patient section navigation, complete and partial records, report downloads, and responsive layouts. In the complete workspace, retained browser captures
are grouped under `../artifacts/screenshots/website/playwright` and browser session
logs under `../artifacts/browser/website-session`. New standalone captures can use
the ignored `output/playwright` folder. Deployment credentials, `.env.local`,
cached tools, logs, and backups are excluded from Git.
