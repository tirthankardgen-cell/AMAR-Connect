# Staff accounts and clinical access

## Create and approve a doctor profile

The sign-in screen has separate **Clinical** and **Centre** choices. A device operator uses **AMAR Centre** for intake and assigned devices. The designated super admin selects **AMAR Command**, or opens `/login?role=admin` directly. The server checks the selected login against the account's current membership. Invitation links open the role assigned by the administrator. Account recovery and invitation entry replace the login form in the same screen.

For first-time phone verification, select the country by name or calling code and enter the mobile number. The selector starts at India (+91) and formats the number for Firebase. After enrollment, sign in again and confirm the six-digit text message code to enter the dashboard. Returning users see the last digits of their enrolled phone. A new code can be requested after 30 seconds. The production Firebase SMS delivery policy currently enables India.

Choose **Continue with Google** beside the Google G to use a Google work account. If Google opens a browser check before sending an SMS, complete it in the same tab. **Cancel request** returns to the form. A browser check that times out can be retried.

1. Sign in as a super admin. Open **Staff and access → Clinics and devices** and register the clinic or camp.
2. Choose **Invite doctor or staff**, enter the doctor's work email, select **Doctor** and assign one or more sites. Deliver the one-time link privately. It expires after seven days. Reissuing an invitation replaces the previous link.
3. The doctor opens the link, creates a sign-in or chooses **Use my existing sign-in**, verifies the work email and enrolls a phone for MFA. After verifying the second factor, enter full name, specialty, registration number and registration authority. The doctor can edit these details under **My doctor profile**.
4. The admin checks the clinician's credentials, opens the pending staff profile, selects **Active**, and records the verification reference. A change to professional details returns the profile to review.
5. Under **Patient access**, enter the patient ID, site, eligible doctor or site care group, permitted sections and visits, consent reference and expiry. All sections and all visits are selected by default so a grant opens the whole record; uncheck them only when the consent is narrower. Confirm historical visit-to-site associations against source evidence. Grant full-history export only when the consent permits it. An active doctor already opens every registered patient; a grant narrows that patient's record and controls export. The next private request enforces approval changes and revocations.

The super admin can open **Patient directory** from the staff home or sidebar. Active doctors and the super admin see every registered patient. A doctor with no grant for a patient reads the whole registered record but cannot export it; an explicit grant narrows sections and visits and can permit the PDF. The super admin reviews the whole record for oversight, including sections a limited doctor grant would hold back. Every clinical read and report release remains in the audit trail. The record header also offers **Edit** for the name, age, sex or mobile number and **Delete**, which requires typing the patient ID and removes the record, images, scope and grants. Both actions are audited.

Device operators use **Intake and devices** to register a patient, correct name, age, sex or mobile, attach a portrait or visit image, and see assigned-device status. The signed-in staff UID accompanies each web change. Device operators can work locally on Module 2 while the website is unavailable. A super admin manages memberships and grants.

## Firebase records

| Path | Purpose |
| --- | --- |
| `staff/{uid}` | Work email, name, role, profile status, site IDs, professional details, revision and verification. |
| `staff_setup/first_admin`, `staff_emails/{digest}`, `staff_invitations/{digest}` | Controlled bootstrap, unique email membership and expiring invitations. Invitation tokens are hashed at rest. |
| `staff_sessions/{digest}` | Issued and expiry times for a revocable eight-hour Firebase session. Sign-out removes its server entry. |
| `sites/{id}`, `devices/{id}` | Site names, device assignments and retirement. The operator sees a confirmed source state with its timestamp, or **Unknown**. |
| `patient_grants/{id}` | Patient, site, individual or site group, sections, visit scope, export permission, authority reference, approver, start, expiry and revocation. |
| `patient_scopes/{id}`, `patient_scopes/{id}/visits/{sessionId}` | Verified site membership for intake and clinical visits. An active clinical account reads every registered patient. A limited grant still needs a mapped or sole-candidate site for its listed visits; conflicting provenance holds the affected data for review. |
| `intake_requests/{requestId}`, `registration_counters/{prefix}` | Retry identity and atomic registration sequence. Corrections preserve the original registration and create a change event. |
| `staff_audit/{eventId}` | Server timestamp, actor, action, subject reference and outcome. The application appends access and change events. |

The public demo reads bundled fixtures. The private application verifies the Firebase session and current staff document on every request. Clinical responses and original images use private, no-store responses. The PDF endpoint rechecks the entire record and logs the release before serving the report inputs. Gateway records without a site mapping stay visible to active clinical staff; a limited grant holds them until a verified mapping exists. Legacy external media awaits verified migration. Permanent deletion awaits the owner's retention and gateway-replay policy. [Patient record and PDF contract](PATIENT_HISTORY.md)

## Local staff workflow

Use Node 26 and Java 21. From the standalone checkout, start all three emulators with a fictional project ID.

```sh
npx firebase-tools@15.35.0 emulators:start --project demo-immortals --only auth,firestore,storage
```

Set the following values in a local shell or ignored environment file for the Next.js process. Supply the same server environment to the bootstrap command. Use the Auth emulator's local email-verification and SMS messages when testing.

```dotenv
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-immortals
NEXT_PUBLIC_FIREBASE_API_KEY=fictional
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=demo-immortals.firebaseapp.com
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=demo-immortals.appspot.com
NEXT_PUBLIC_AUTH_EMULATOR_HOST=127.0.0.1:9099
STAFF_FIREBASE_PROJECT_ID=demo-immortals
STAFF_STORAGE_BUCKET=demo-immortals.appspot.com
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
FIRESTORE_EMULATOR_HOST=127.0.0.1:8085
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199
```

Run `npm run dev`. Issue the first invitation from an administrator's terminal. Node can load the same local env file for this standalone script.

```sh
node --env-file=.env.local scripts/bootstrap-staff.ts administrator@example.invalid http://127.0.0.1:3000 demo-immortals
```

For a designated **existing** verified Firebase account, append its UID after the project argument. The trusted command matches its email, UID and active status, binds the first-admin record transactionally, and can be retried. The owner opens **AMAR Command**, chooses **Continue with Google**, enrolls a phone with country code, and signs in again to verify the second factor. **Forgot password?** sends a recovery email for password accounts. A lost second factor requires identity verification through the organization's recovery process. [Production administrator login](https://amar-connect.vercel.app/login?role=admin)

## Hosted pilot and cutover

- Google sign-in on the production website requires `amar-connect.vercel.app` in Firebase Authentication's authorized domains. Direct browser access to Cloud Storage uses the production origin in the [bucket CORS configuration](../storage.cors.json).
- Both environments use the existing Blaze project `immortals-3`. The signed-out home is `/`. A verified session returns the user to their role dashboard. Older visits retain their patient, event and session IDs, timestamps, attribution and missing values in the original database. Add consent grants and verified site mappings when authorized. No clinical data copy or import is required.

| Host scope | `STAFF_FIRESTORE_DATABASE_ID` | `STAFF_STORAGE_BUCKET` | `STAFF_AUTH_TENANT_ID` |
| --- | --- | --- | --- |
| Vercel Production | `(default)` | `immortals-3.firebasestorage.app` | Unset (root Firebase accounts) |
| Preview of `codex/staff-profile-pilot` | `staff-staging` | `immortals-3-staff-staging` | The provisioned `staff-staging-…` Identity Platform tenant |

- Set `NEXT_PUBLIC_FIREBASE_PROJECT_ID` and `STAFF_FIREBASE_PROJECT_ID` to the project ID. Each target has its own sensitive `STAFF_IDENTITY_CREDENTIALS` and `STAFF_RECORDS_CREDENTIALS` in Vercel. The `immortals-web-{prod,stage}-records` accounts have database-conditioned Firestore access and object access on their respective buckets. The corresponding `-auth` accounts issue session cookies. Staging user lookup is bound to its tenant. Identity Platform also requires `firebaseauth.users.createSession` at project scope for tenant cookie issuance. The website checks the token's tenant and the session's entry in its own database. Other preview branches have no private staff credentials. The field gateway retains its own service identity.
- Email/password and Google sign-in are configured. Production SMS MFA is enabled for India. The owner or an authorized administrator can review the SMS region policy for staff in another country. Production access grants require real verification and consent references. Use fictional accounts and grants in staging.
- Add a bucket lifecycle **Delete** action with minimum object age one day and prefix `staff-intake-parts/`. Merge this rule with existing lifecycle settings. Completed uploads remove their temporary part immediately. The lifecycle handles interrupted larger uploads. Firestore TTL can clean expired `staff_sessions` using `expiresAt`.
- Run `npm run check` and `npm run test:rules`. Exercise invitation, email and phone verification, pending approval, two sites, revocation, original-media access, an exported report and operator intake in staging. Verify Module 0 gateway write/replay and original transfer on the intended gateway.
- The first production administrator was bound to the verified account designated by the owner. Before issuing clinical access, review clinician credentials, consent authority, sites and historical visit mappings. The organization still owns account recovery procedures, retention periods and deletion policy.
- Run `firebase deploy --project immortals-3 --config firebase.staging.json --only firestore,storage` for staging. Use `firebase deploy --project immortals-3 --config firebase.json --only firestore:rules,storage` for production. Both files publish the same restrictive rules to their respective resources. Verify each release and anonymous denial independently. For recovery, retain private rules and deploy a compatible staff build or a public landing page with staff maintenance. Preserve patient originals, grants, audit events and queued device captures.
