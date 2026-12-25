import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft, ArrowRight, AudioLines, Building2, ClipboardList, HeartPulse, Landmark, Radio, ShieldCheck, Stethoscope, Tablet } from 'lucide-react';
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
          <Image src="/amar-wordmark.png" width={576} height={119} loading="lazy" alt="AMAR" />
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
              Staff sign in <ArrowRight size={16} />
            </Link>
          </>
        )}
      </header>
      <main id="content">{children}</main>
      <footer className="public-footer">
        <strong>AMAR Connect</strong>
        <div>
          <Link href="/contact" aria-current={current === '/contact' ? 'page' : undefined}>Enquiries</Link>
          <Link href="/privacy" aria-current={current === '/privacy' ? 'page' : undefined}>Privacy</Link>
          {!loginPage && <Link href="/demo">Sample records</Link>}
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
          <h1>Field screening.<br/><span>Connected care.</span></h1>
          <p>
            Capture visits offline. Review measurements, ECG traces and transcripts together when the field team reconnects.
          </p>
          <div className="hero-actions">
            <Link className="button primary" href="/demo">
              Explore sample patients <ArrowRight size={16} />
            </Link>
            <Link className="text-button" href="#portals-title">
              Find your portal
            </Link>
          </div>
        </div>
        <figure className="station-preview">
          <div>
            <Image
              loading="lazy"
              src="/screening-station.png"
              width={1024}
              height={600}
              sizes="(max-width: 760px) 100vw, 560px"
              alt="AMAR touchscreen home with Start Screening, Patient Records and Device & Settings"
            />
          </div>
          <figcaption><Tablet size={15}/>Module 2 · Field screening touchscreen</figcaption>
        </figure>
      </section>
      <section className="portal-directory" aria-labelledby="portals-title">
        <h2 id="portals-title">Access AMAR Connect</h2>
        <p>New to the team? Sign in through Clinical or Centre to request access from your administrator.</p>
        <ul>
          {([
            [portalNames.doctor, 'Doctors and clinical experts', '/login?role=doctor', Stethoscope],
            [portalNames.device_operator, 'Patient intake and devices', '/login?role=operator', Building2],
            [portalNames.super_admin, 'Administration and access', '/login?role=admin', ShieldCheck],
            ['AMAR Public Health', 'Department information', '/public-health', Landmark],
          ] as const).map(([name, audience, href, Icon]) => (
            <li key={href}><Link href={href}>
              <Icon size={20}/><strong>{name}</strong><small>{audience}</small><ArrowRight size={16} aria-hidden="true" />
            </Link></li>
          ))}
        </ul>
      </section>
      <section className="sample-visits" aria-labelledby="sample-visits-title">
        <h2 id="sample-visits-title">Inside a sample patient record</h2>
        <div>
          <Link href="/demo/patients/DEMO-001?section=history">
            <HeartPulse aria-hidden="true" />
            <span><strong>Visit history</strong><small>Compare readings, ECG traces and care notes across two visits.</small></span>
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
          <Link href="/demo/patients/DEMO-006?section=transcripts">
            <AudioLines aria-hidden="true" />
            <span><strong>Visit transcripts</strong><small>Follow the speakers and download a patient report as a PDF.</small></span>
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
              Clinicians review each visit and can download a patient report when authorized.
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
        'Staff sign in with a verified work email or Google account. Approved clinicians can open patient records and download PDF reports.',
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
        'Staff profiles include a work identity, assigned clinics and any professional details supplied. Approved clinical staff can view registered patients and download PDF reports for their authorized view. Patient permissions can restrict the visits and sections they see.',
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
              For device and software enquiries, use the AMAR project’s GitHub channel. For patient records, contact your screening site. To join a team, sign in and request access.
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
