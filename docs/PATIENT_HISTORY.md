# Patient history and report contract

The doctor directory scrolls through every registered patient matching the current filters. It paints the first ten patients as soon as they arrive and appends the next pages in the background, with placeholder rows instead of a blocking spinner, while background refreshes wait for all pages before replacing an already-loaded directory so multi-page counts never flicker. Search inputs across the directory, transcripts and intake list are debounced, and patient portraits appear directly in directory rows/tiles, recent measurements and the intake list. The public demo uses a separate fictional directory. Opening a patient shows **Patient profile**. The demo supports reading and downloading fictional records only.

In **Edit**, staff with the required profile and image access can add or replace a profile photo. Preview a JPEG, PNG or WebP up to 8 MiB, confirm permission and choose **Save details**. Uploaded images are automatically converted to WebP and lazy-loaded across the workspace (and existing PNG/JPEG Storage originals are converted on demand to WebP with Redis/memory byte caching). Uploads above 4 MiB use two retryable parts. A photo has its own attribution and does not create a visit. The latest portrait appears beside the patient name in the directory, patient lists, record header and report. Previous portraits remain available separately.

Every authorized staff record header offers **Edit** and **Delete**. Edit corrects the name, age, sex or mobile number and records the editor, time and changed fields under `profile_changes`; a concurrent change to the same field asks for a reload. Delete asks for the patient ID, then permanently removes the profile, visits, readings, transcripts, care entries, images, scope and grants, writing the release to `staff_audit` first. Both actions are available to active doctors and the super admin. The left panel switches between profile, latest readings, visit history and transcripts, one view at a time. On small screens the four views also appear below the patient header. **Menu** opens the sidebar, including sign-out. **Back to directory** sits immediately below the AMAR Connect logo. The selected view can be bookmarked using `?section=information`, `overview`, `history` or `transcripts`. Earlier section bookmarks also open the matching view.

Visit history shows the conversation alongside measurements, care decisions and images for the same patient and monitoring session. **Transcripts** searches the visible visits by phrase, speaker, language, operator, date or ID. Both views link back to the matching visit. When text is missing or outside the authorized view, the page makes no claim about whether audio was captured. The website displays supplied speech data. It does not record or transcribe audio. Records missing a session ID appear under “Session unrecorded”. A patient can have a profile alone, a single measurement, speech, care notes, images supplied to the view, or any combination.

An active doctor, clinical expert and the super admin open every registered patient and can download the patient PDF report directly. With no grant for a patient, the doctor can read the whole record and export its vital signs. An explicit grant narrows that patient (and its exported PDF) to its permitted sections and visits. A grant with **all visits** also covers the whole record when the Module 0 gateway stored no site on a session: an unverified session is attributed to the only authorized site for that patient. Active centre users can also download PDF reports for patients at their assigned sites under **Intake & devices**, and active administrators have full access across every patient record, PDF download, portrait/image attachment and intake action; a revoked or expired grant closes a doctor's narrowed view again. Clinical reads and report releases are logged in `staff_audit`.

## Firestore paths

All paths below are relative to `patients/{patient_id}`. The path's patient ID governs association. Readings, sessions, clinical events and transcripts each retain their own document identity. History queries include older documents without an indexed capture-time field and order the decoded times for display.

| Path | Contents |
| --- | --- |
| Patient document | Original registration identity, demographics, optional `created_by`, mobile, device and legacy `profile_details`. Staff registration records the signed-in creator's name and UID, site and mobile number. Mobile numbers are strings of 7–15 digits with optional leading plus. |
| `profile_edits` on the patient document | Current staff intake corrections to name, age, sex and mobile, with the latest editor, edit ID and server time. Existing clinician, ward, bed, contact and notes corrections are retained. The directory, history header and PDF apply these corrections. The original registration fields keep offline gateway submissions associated with the same patient. |
| `profile_changes/{editId}` | The same transaction records the patient ID, editing operator, server time and names of the changed fields. Edits to different fields merge. A conflicting edit to the same field asks the operator to review the current value. |
| `sessions/{monitoring_session_id}` | Patient/session IDs, device ID, original `started_at`, optional `ended_at`, recording mode. A session can exist without measurements. |
| `monitoring/latest` | Most recent sensor snapshot by original capture time. Non-measurement clinical entries leave it in place. Older gateways can have a note here. The directory checks saved measurements when needed. |
| `readings/{submission_uuid}` | Immutable captures with `reading_id`, patient/session/device IDs, radio session and sequence, original `captured_at` or legacy `timestamp`, `received_at`, `uploaded_at`, source units, sensor states, waveform arrays, and supplied Module 1/3 measurements. |
| `transcripts/{event_uuid}` | Patient/session/device IDs, original `started_at`, optional `ended_at`, gateway receipt and upload times, language, transcription/diarization models, model version, quality, review state, optional original full text and segments. Each segment stores its text, session-scoped speaker ID, start/end offsets in milliseconds and optional quality. Legacy text without offsets is displayed with its time unrecorded. |
| `care_events/{event_uuid}` | Patient/session/device IDs, capture, receipt and upload times, `category`, `text`, optional `recorded_by`, `model`, `model_version`, `review_status`, `language`, `quality` and `source_refs` identifying the evidence. |

The Module 0 gateway commits the session and event in one Firestore transaction. A retry uses the same document ID and preserves the first receipt/upload metadata. Older gateway `readings` containing Module 2 `note` or `input` text are also displayed. If the canonical event exists, the report includes the note once.

## Clinical entries

Use one event per observation or decision. The allowed `category` values are `checkup`, `recommended`, `not_recommended`, `ai_suggestion`, `treatment_done`, `treatment_not_done`, `summary` and `note`. An explicit decision records what happened. Absence of an event leaves the outcome unknown. The website displays supplied AI suggestions with their model, sources and recorded review state. Model inference and actual treatment decisions occur elsewhere.

For example, a gateway-created synthetic event can contain the following fields in addition to its patient/session/device and timing metadata.

```json
{
  "category": "treatment_not_done",
  "text": "The planned follow-up was deferred.",
  "recorded_by": "Example clinician",
  "review_status": "Reviewed",
  "source_refs": ["example-transcript-event"]
}
```

## Measurements and ECG

The profile identifies the patient creator. Each capture, transcript and care event can supply its own `operator`. The clinician who authors a care decision can also be recorded in `recorded_by`. The dashboard and report show “Operator not recorded” for missing attribution. Each reading's **Recorded GPS location** comes from its own Module 1 `gps` sensor. Display requires a fresh fix with finite latitude and longitude in range. Retain a measured zero, original fix time, no-fix status and missing data. The dashboard uses the capture's coordinates in decimal degrees.

Capture details show each supplied sensor field, unit, status and source age/time. A numeric zero is a value. Null or absent measurements remain unavailable. Stored captures keep their capture-time values. Live values expire according to source time. ECG-derived rate, provisional ECG candidate rate and optical pulse rate have distinct labels. Body temperature is displayed in Fahrenheit with its MLX90614 sensor label while the stored capture stays in Celsius; estimated SpO2 retains its measurement label. The pressure module's raw bench counts are displayed in counts. Weight and height retain their transmitted units and independent observation times.

**Latest readings**, expanded **Visit history** and the PDF show measured values before calculated results. Calculations use a single capture and preserve its original values, units and time. Module 0 stores `derived_vitals` version 2 with each eligible reading and latest document. The backfill script supports dry runs, private backups and update-time preconditions. The dashboard also calculates from eligible source measurements while older gateway software remains in use.

- Height and weight yield BMI (kg/m²) and Mosteller body surface area (square root of height in cm times weight in kg divided by 3600).
- Optical heart rate yields mean pulse interval in milliseconds (60000 divided by beats per minute). ECG candidate rates are excluded.
- A complete cuff pair in mmHg yields pulse pressure (systolic minus diastolic) and estimated mean arterial pressure (systolic plus twice diastolic, divided by three). The shock index divides optical pulse rate by systolic pressure when both are captured together. When both source times are recorded they must be within three seconds. Ambient pressure and bench counts cannot supply BP.
- An eight-second ECG or optical pulse trace with at least five accepted intervals and signal quality of at least 50% can yield RMSSD, SDNN and an experimental variability-based stress score. The source is labelled. The score has no validated medical range. Adult comparison ranges appear only for recorded ages of at least 18.

The ECG and optical plots use the original eight-second window ending at capture, with labelled time and amplitude axes. Each heavy vertical grid interval is 0.2 seconds. The vertical scale follows the supplied signal and unit, including mV at the ADC for ECG. Missing/invalid samples, non-increasing times and acquisition gaps interrupt the trace. A clear marker or disabled ECG yields an empty strip. This is a single acquisition channel with adaptive amplitude scale.

## Images and PDF

Centre users and administrators attach portraits, prescriptions and injury images under **Intake & devices**. An optional visit, caption and original capture time accompany the media authorization reference. JPEG, PNG and WebP uploads can be up to 8 MiB. The server assembles larger files from two authenticated requests and computes the original's SHA-256 digest.

New dashboard originals use `patients/{patientId}/images/{requestId}`. Object metadata records the kind, site, session, caption, capture time, operator, staff UID, digest and authorization reference. Earlier portraits and gateway `device-{eventUuid}` objects share this folder. The server checks current image and encounter permissions before returning original bytes. Unscoped objects and unreviewed external references await verified migration. The organization remains responsible for retention and gateway replay policy.

Choose **PDF** in a directory or intake row, or use either report button on a patient tab. **Latest report** uses the visit of the newest authorized vital sign, or only that capture if it has no session. **Full report** includes all authorized vital sign captures, newest first. A transcript-only visit cannot displace a measurement. Empty reports state that no vital signs are available.

Each staff export rechecks permissions and logs `report.release`. The server returns only basic patient identification and timed measured and calculated rows. The A4 PDF uses AMAR letterhead, units, source notes, comparisons and page numbers. Transcripts, notes, contact details, locations, waveforms, images and JSON attachments are excluded. Original records remain available in the authorized dashboard. Local Noto fonts support English, Bengali and Hindi.

## Local verification

Run `npm run check` on Node 26 and `npm run test:rules` with Java 21. The public `/demo` and `/demo/patients/DEMO-001` routes use fictional in-memory records. Every fictional visit includes a conversation. DEMO-005 has one temperature sensor and DEMO-006 has only speech. DEMO-007 and DEMO-008 have no visits. The staff guide describes local Firebase Auth, Firestore and Storage emulator testing. [Local staff workflow](STAFF_ACCESS.md#local-staff-workflow)
