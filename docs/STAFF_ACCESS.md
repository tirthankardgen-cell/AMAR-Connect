# Staff accounts and clinical access

## Prototype team setup

1. Choose **Clinical** or **Centre**. Sign in with Google or a verified work email. **Continue with Google** opens a popup; when a browser or webview does not provide `window.open`, it opens the same popup through an anchor link that preserves the opener so the Firebase helper can return the selected account. It falls back to a full-page redirect only when the popup is otherwise blocked or unsupported; the redirect result is consumed once on return and a missing result shows a readable error instead of silently returning to sign-in. The fallback first opens a same-origin tab and gives Firebase its real window handle. After successful authentication the browser confirms the staff session cookie and matching staff ID before opening the dashboard. If cookies are blocked, allow site cookies and retry. **Create account** sends an email verification link for a new password account.
2. Confirm your name, choose **Doctor**, **Clinical expert** or **Centre user**, then choose **Send request**. Pending staff can see their status and account only. They cannot request administrator privileges.
3. In **AMAR Command → Team & access → Team**, review **Access requests**. Choose the clinic or camp and select **Approve**, or select **Decline** to disable the request. A single site is preselected. When no site exists, enter its name here. The pending workspace updates on focus or within 30 seconds while visible.

Doctors and clinical experts use AMAR Clinical and share clinical permissions. Centre users work in AMAR Centre with device operator permissions. Changes to a clinical name require a new approval. Two-step SMS verification (`STAFF_PHONE_MFA_ENABLED` and `src/components/phone-verification.tsx`) is disabled for now and preserved for a future update.

## Staying signed in

A successful staff sign-in persists in the same browser profile using the Firebase SDK. The server issues a renewable 14-day HTTP-only cookie. On expiry, the browser restores the workspace using a fresh Firebase ID token. The server verifies revocation, tenant, identity, membership and administrative invalidation. Pending users remain pending during renewal. Failed sign-ins cannot create a remembered membership.

Always select **Sign out** before leaving a shared device. This clears the remembered account and browser session, deletes its server entry and notifies other open workspace tabs. Clearing browser storage, private browsing, account disablement and revoked credentials can require a new sign-in. Sign out when connected and wait for the sign-in screen.

## Deferred production controls

The pilot uses verified identity and an administrator decision for requests. Before clinical production, revisit credential checks, multi-factor enrollment for requested roles, access reviews, shared-device session policy, recovery, retention and field acceptance. Keep patient consent and export authorization in place during the pilot.

**Invitations → Detailed invitation** remains available for existing processes, multi-site assignments and administrators. Share the one-time link privately. Links expire in seven days. Invited clinical staff provide professional details and a verification reference is required for activation. Two-step SMS verification is currently disabled (preserved behind `STAFF_PHONE_MFA_ENABLED` for a future release). Existing password users can select **Use existing sign-in**.

## Patient access

Approved clinicians and administrators see the patient directory and can download PDF reports directly. A clinician can read and export a registered record with no applicable grant history. When a previously applicable grant expires or is revoked, access stays closed until another current grant applies. A grant can narrow access (and the exported PDF) to particular sections and visits. Administrators have full access across every workspace section, patient record, portrait or visit-image upload, intake action and all-visits vital signs PDF download.

In **Team & access → Patient access**, enter the patient ID, site, clinician or site group, permitted sections and visits, consent reference and expiry. Verify any visit-to-site associations against source evidence. The server checks current permissions again and audits every report release.

**Intake & devices** lets centre users and administrators register patients, correct intake details, attach authorized images, download patient PDF reports for their sites and check devices. Website changes carry the signed-in staff UID. Offline field work on Module 2 is independent of the website.

## Firebase records

| Path | Purpose |
| --- | --- |
| `staff/{uid}` | Work email, name, role, profile status, site IDs, professional details, revision and verification. Optional `byRequest` marks administrator-reviewed onboarding and `expert` identifies a clinical expert within the doctor role. |
| `staff_setup/first_admin`, `staff_emails/{digest}`, `staff_invitations/{digest}` | Controlled bootstrap, unique email membership and expiring invitations. Invitation tokens are hashed at rest. |
| `staff_sessions/{digest}` | Issued and expiry times for a renewable, revocable Firebase session. Sign-out removes its server entry. |
| `sites/{id}`, `devices/{id}` | Site names, device assignments and retirement. The operator sees a confirmed source state with its timestamp, or **Unknown**. |
| `patient_grants/{id}` | Patient, site, individual or site group, sections, visit scope, export permission, authority reference, approver, start, expiry and revocation. |
| `patient_scopes/{id}`, `patient_scopes/{id}/visits/{sessionId}` | Verified site membership for intake and clinical visits. An active clinical account reads every registered patient. A limited grant still needs a mapped or sole-candidate site for its listed visits; conflicting provenance holds the affected data for review. |
| `intake_requests/{requestId}`, `registration_counters/{prefix}` | Retry identity and atomic registration sequence. Corrections preserve the original registration and create a change event. |
| `staff_audit/{eventId}` | Server timestamp, actor, action, subject reference and outcome. The application appends access and change events. |

The public demo reads bundled fixtures. The private application verifies the Firebase session and current staff document on every request. Clinical responses and original images use private, no-store responses. The PDF endpoint rechecks the entire record and logs the release before serving the report inputs. Gateway records without a site mapping stay visible to active clinical staff; a limited grant holds them until a verified mapping exists. Legacy external media awaits verified migration. See the record contract for confirmed deletion and retention considerations. [Patient record and PDF contract](PATIENT_HISTORY.md)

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

For a designated **existing** verified Firebase account, append its UID after the project argument. The trusted command matches its email, UID and active status, binds the first-admin record transactionally, and can be retried. The owner opens **AMAR Command** and signs in with Google or a verified work email (two-step phone verification is disabled for now and retained for a future update). **Forgot password?** sends a recovery email for password accounts. [Production administrator login](https://amar-connect.vercel.app/login?role=admin)

## Hosted pilot and cutover

- Google sign-in on the production website requires `amar-connect.vercel.app` in Firebase Authentication's authorized domains. Direct browser access to Cloud Storage uses the production origin in the [bucket CORS configuration](../storage.cors.json).
- Both environments use the existing Blaze project `immortals-3`. The signed-out home is `/`. A verified session returns the user to their role dashboard. Older visits retain their patient, event and session IDs, timestamps, attribution and missing values in the original database. Add consent grants and verified site mappings when authorized. No clinical data copy or import is required.

| Host scope | `STAFF_FIRESTORE_DATABASE_ID` | `STAFF_STORAGE_BUCKET` | `STAFF_AUTH_TENANT_ID` |
| --- | --- | --- | --- |
| Vercel Production | `(default)` | `immortals-3.firebasestorage.app` | Unset (root Firebase accounts) |
| Preview of `codex/staff-profile-pilot` | `staff-staging` | `immortals-3-staff-staging` | The provisioned `staff-staging-…` Identity Platform tenant |

- Set `NEXT_PUBLIC_FIREBASE_PROJECT_ID` and `STAFF_FIREBASE_PROJECT_ID` to the project ID. Each target has its own sensitive `STAFF_IDENTITY_CREDENTIALS` and `STAFF_RECORDS_CREDENTIALS` in Vercel. Optional `REDIS_URL` (or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` / Vercel KV variables) enables shared Redis caching for authorized directory pages, clinical records, intake lists and WebP media transforms (with automatic versioned invalidation on writes and an in-memory LRU fallback when unset). The `immortals-web-{prod,stage}-records` accounts have database-conditioned Firestore access and object access on their respective buckets. The corresponding `-auth` accounts issue session cookies. Staging user lookup is bound to its tenant. Identity Platform also requires `firebaseauth.users.createSession` at project scope for tenant cookie issuance. The website checks the token's tenant and the session's entry in its own database. Other preview branches have no private staff credentials. The field gateway retains its own service identity.
- Email/password and Google sign-in are configured. Two-step SMS MFA is currently disabled at both the application (`STAFF_PHONE_MFA_ENABLED = false`) and Firebase Identity Platform (`multiFactorConfig.state = 'DISABLED'`) layers while preserving enrolled phone numbers and `src/components/phone-verification.tsx` for a future update. Production access grants require real verification and consent references. Use fictional accounts and grants in staging.
- Add a bucket lifecycle **Delete** action with minimum object age one day and prefix `staff-intake-parts/`. Merge this rule with existing lifecycle settings. Completed uploads remove their temporary part immediately. The lifecycle handles interrupted larger uploads. Firestore TTL can clean expired `staff_sessions` using `expiresAt`.
- Run `npm run check` and `npm run test:rules`. Exercise invitation, email and phone verification, pending approval, two sites, revocation, original-media access, an exported report and operator intake in staging. Verify Module 0 gateway write/replay and original transfer on the intended gateway.
- The first production administrator was bound to the verified account designated by the owner. Before issuing clinical access, review clinician credentials, consent authority, sites and historical visit mappings. The organization still owns account recovery procedures, retention periods and deletion policy.
- Run `firebase deploy --project immortals-3 --config firebase.staging.json --only firestore,storage` for staging. Use `firebase deploy --project immortals-3 --config firebase.json --only firestore:rules,storage` for production. Both files publish the same restrictive rules to their respective resources. Verify each release and anonymous denial independently. For recovery, retain private rules and deploy a compatible staff build or a public landing page with staff maintenance. Preserve patient originals, grants, audit events and queued device captures.
