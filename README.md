# AMAR Connect

AMAR Connect is the web platform for **AMAR — Automated Medical Assessment & Recording**. AMAR Clinical serves clinicians, AMAR Centre serves hospital and screening centre operators, and AMAR Command serves the central administrator. Government departments can find the project contact through AMAR Public Health while department reporting is planned.

The website bundles its artwork. From this checkout, `node scripts/generate-brand-assets.mjs` rebuilds the wordmark, ECG lockup, sharing card and app icons using the wordmark and ECG lockup in the parent workspace at [`../docs/planning/ui/README.md`](../docs/planning/ui/README.md). A standalone checkout can pass the directory containing those originals as the script argument. The generator draws a compact A and cross for browser and installed-app icons. Update the asset versions in the manifest, metadata, layout and application shell when replacing them. The home page shows the Module 2 interface rendered locally at 1024 × 600.

Visitors can explore a fictional directory at `/demo`. Staff sign in through **Clinical**, **Centre** or **Admin**. **Overview** shows the actions for the current role. Clinicians see recent measurements there and can open **Patient directory** to search and filter the full list.

Each patient has a **Patient profile**, **Latest readings**, **Visit history** and searchable **Transcripts**. Patient portraits appear in the **Patient directory**, **Recent measurements**, **Intake & devices** list and record header, with lazy-loaded WebP image delivery, debounced search inputs and versioned Redis caching (falling back cleanly to bounded in-memory caching when Redis is unset). Visit history groups measurements, waveforms, transcripts, care decisions and images by monitoring session. Each capture also shows derived BMI and body surface area when height and weight are supplied, plus labelled short-term HRV (RMSSD/SDNN) and a screening stress heuristic from the capture's 8-second ECG or optical pulse waveform (stored in `derived_vitals` by the Module 0 gateway and the `scripts/backfill-derived-vitals.mjs` backfill script). The directory, every patient view and **Intake & devices** offer **Latest report** and **Full report** vitals-only PDFs. Both show measured results first, followed by calculations including pulse interval, pulse pressure, estimated mean arterial pressure and the pulse-to-systolic-pressure ratio when the required inputs are available. The server checks record authorization and logs the release before each download. [Patient history and Firestore contract](docs/PATIENT_HISTORY.md)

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

## Staff accounts and patient access

New staff sign in with a verified work email or Google account, enter a name, select **Doctor**, **Clinical expert** or **Centre user** and send a request. The administrator assigns a clinic and approves or declines under **Team & access → Access requests**. Doctors and clinical experts share clinical permissions. A centre user manages intake and images at assigned sites. Requested accounts need no invitation, professional registration form or phone setup during this prototype. The browser remembers successful sign-ins. Choose **Sign out** on shared devices. [Staff setup](docs/STAFF_ACCESS.md)

Approved clinicians and administrators can review registered patients and download PDF reports. Explicit grants can limit the sections and visits clinicians can see (and narrow their exported PDF accordingly). Assigned centre users can also download PDF reports for patients at their sites under **Intake & devices**, and visitors can download fictional sample PDFs in `/demo`. Administrators have full access across patient review, PDF downloads, portrait/image uploads and intake.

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
