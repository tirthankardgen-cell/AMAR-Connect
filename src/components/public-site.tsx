import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft, ArrowRight, AudioLines, ClipboardList, HeartPulse, Radio, Stethoscope } from 'lucide-react';
import { PROJECT_NAME } from '@/lib/site-metadata';
import { portalNames } from '@/lib/staff';
import type { ReactNode } from 'react';
const publicLinks = [
  ['/', 'Home'], ['/how-it-works', 'How it works'], ['/about', 'About'], ['/contact', 'Contact'],
] as const;
export function PublicSite({ children, loginPage = false, current }: { children: ReactNode; loginPage?: boolean; current?: string }) {
  return (
    <div className={loginPage ? 'public-site login-site' : 'public-site'}>
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className="public-header">
        <Link href="/" className="public-brand" aria-label="AMAR Connect home">
          <Image src="/amar-wordmark.png" width={576} height={119} alt="AMAR" unoptimized />
          <span>Connect</span>
        </Link>
        {loginPage ? (
          <Link href="/" className="login-home"><ArrowLeft size={16} /> Back to home</Link>
        ) : (
          <>
            <nav aria-label="Public website">
              {publicLinks.map(([href, name]) => <Link key={href} href={href}
                aria-current={current === href ? 'page' : undefined}>{name}</Link>)}
            </nav>
            <Link className="button primary" href="/login">
              Sign in <ArrowRight size={16} />
            </Link>
          </>
        )}
      </header>
      <main id="content">{children}</main>
      <footer className="public-footer">
        <strong>AMAR Connect</strong>
        <div>
          <Link href="/contact" aria-current={current === '/contact' ? 'page' : undefined}>Project contact</Link>
          <Link href="/privacy" aria-current={current === '/privacy' ? 'page' : undefined}>Privacy</Link>
          {!loginPage && <Link href="/demo">Fictional demo</Link>}
        </div>
      </footer>
    </div>
  );
}
export function PublicHome() {
  return (
    <PublicSite current="/">
      <section className="public-hero">
        <div>
          <div className="product-name">Automated Medical Assessment &amp; Recording</div>
          <h1>Health screening in the field.</h1>
          <p>
            Record a patient visit offline, then bring the readings, ECG and conversation together for
            clinical review when the gateway connects.
          </p>
          <div className="hero-actions">
            <Link className="button primary" href="/demo">
              Explore a sample record <ArrowRight size={16} />
            </Link>
            <Link className="text-button" href="/how-it-works">
              How it works
            </Link>
          </div>
        </div>
        <figure className="station-preview">
          <div>
            <Image
              priority
              src="/screening-station.png"
              width={1024}
              height={600}
              alt="AMAR touchscreen home with Start Screening, Patient Records and Device & Settings"
            />
          </div>
          <figcaption>Module 2 · Field screening touchscreen</figcaption>
        </figure>
      </section>
      <section className="portal-directory" aria-labelledby="portals-title">
        <h2 id="portals-title">Choose your portal</h2>
        <ul>
          {[
            [portalNames.doctor, 'Doctors and clinicians', '/login?role=doctor'],
            ['AMAR Public Health', 'Government health departments', '/public-health'],
            [portalNames.device_operator, 'Hospitals and screening centres', '/login?role=operator'],
            [portalNames.super_admin, 'Central administrator', '/login?role=admin'],
          ].map(([name, audience, href]) => (
            <li key={href}><Link href={href}>
              <strong>{name}</strong><small>{audience}</small><ArrowRight size={16} aria-hidden="true" />
            </Link></li>
          ))}
        </ul>
      </section>
      <section className="sample-visits" aria-labelledby="sample-visits-title">
        <h2 id="sample-visits-title">Explore a fictional visit</h2>
        <div>
          <Link href="/demo/patients/DEMO-001?section=history">
            <HeartPulse aria-hidden="true" />
            <span><strong>Readings and ECG</strong><small>Review recorded vitals, rhythm strips and care decisions across two visits.</small></span>
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
          <Link href="/demo/patients/DEMO-006?section=transcripts">
            <AudioLines aria-hidden="true" />
            <span><strong>Transcript-only visit</strong><small>Read the speaker-labelled conversation and download the visit as a PDF.</small></span>
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </section>
      <section className="workflow">
        <h2>From a screening visit to a patient record</h2>
        <div>
          <article>
            <ClipboardList />
            <h3>Record a visit</h3>
            <p>
              The field team confirms the patient and saves the available measurements, notes or
              transcript on the device.
            </p>
          </article>
          <article>
            <Radio />
            <h3>Sync when connected</h3>
            <p>
              The Module 0 gateway queues the visit and uploads it with the original capture time and
              operator attribution.
            </p>
          </article>
          <article>
            <Stethoscope />
            <h3>Review the history</h3>
            <p>
              Invited doctors review the records authorized for their clinic or camp. A complete grant
              can also allow a PDF download.
            </p>
          </article>
        </div>
      </section>
    </PublicSite>
  );
}
const contents = {
  'how-it-works': {
    title: 'How it works',
    items: [
      [
        'At the screening site',
        'The touchscreen links a patient to a monitoring session. Measurements can be saved with a single sensor, or a visit can contain only a transcript.',
      ],
      [
        'At the gateway',
        'The Module 0 gateway keeps a durable queue for clinical records and original images. Capture time, source and signal quality travel with the record.',
      ],
      [
        'In the dashboard',
        'Invited staff sign in with a verified work email. Doctors review registered patients and export a full report when consent includes that action.',
      ],
    ],
  },
  about: {
    title: 'About AMAR',
    items: [
      [
        'Offline-first screening',
        `${PROJECT_NAME} supports field teams screening patients and recording visits with intermittent connectivity.`,
      ],
      [
        'The system',
        'Modules 1, 2 and 3 make one AMAR Field Unit: the main unit collects measurements, a detachable touchscreen guides the visit, and a separate station measures height and weight. Module 0 is the gateway that handles cloud synchronization.',
      ],
      [
        'Development and validation',
        'Integrated multilingual transcription and local AI-assisted summaries are under development. Clinical validation and field commissioning are ongoing.',
      ],
    ],
  },
  privacy: {
    title: 'Privacy',
    items: [
      [
        'Public demonstration',
        'The public demonstration uses fictional, bundled records. It operates independently of patient services.',
      ],
      [
        'Staff and patient records',
        'Staff profiles contain work identity, professional registration information and assigned clinics or camps. Authorized staff can review these details. A doctor needs recorded authorization for access to a patient.',
      ],
      [
        'Reports and enquiries',
        'Report releases and access changes are recorded. Handle downloaded copies under your organization’s retention policy. Contact the administrator of your screening site for access, correction or revocation requests.',
      ],
    ],
  },
};
export function PublicInfo({ section }: { section: keyof typeof contents | 'contact' }) {
  return (
    <PublicSite current={'/' + section}>
      <section className="public-article">
        <h1>{section === 'contact' ? 'Contact the project' : contents[section].title}</h1>
        {section === 'contact' ? (
          <>
            <p>
              For device and software enquiries, use the AMAR project’s GitHub channel. For patient
              records or staff invitations, contact the administrator at your screening site.
            </p>
            <a className="button primary" href="https://github.com/tirthankardgen-cell/AMAR/issues">
              Project enquiries <ArrowRight size={16} />
            </a>
            <p className="muted">Keep patient information out of public enquiries.</p>
          </>
        ) : (
          contents[section].items.map(([t, p]) => (
            <section key={t}>
              <h2>{t}</h2>
              <p>{p}</p>
            </section>
          ))
        )}
      </section>
    </PublicSite>
  );
}
