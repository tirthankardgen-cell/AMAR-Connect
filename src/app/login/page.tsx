import { Suspense } from 'react';
import { RestoreStaff } from '@/components/workspace-provider';
import { StaffLogin } from '@/components/staff-login';
import { PublicSite } from '@/components/public-site';
import Link from 'next/link';
import { staffSignInAvailable } from '@/server/firebase';
import { portalNames, privateDestination, signInPortal } from '@/lib/staff';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Staff sign-in',
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
};
export default async function Login({ searchParams }: { searchParams: Promise<{ role?: string; next?: string }> }) {
  const query = await searchParams;
  const portal = signInPortal(query.role ?? null, privateDestination(query.next));
  return (
    <PublicSite loginPage>
      <div className="login-wrap">
        {staffSignInAvailable() ? (
          <Suspense fallback={<div className="public-form surface login-card" aria-busy="true" />}>
            <RestoreStaff destination={privateDestination(query.next)} />
            <StaffLogin tenantId={process.env.STAFF_AUTH_TENANT_ID || null} />
          </Suspense>
        ) : (
          <section className="public-form surface">
            <h1>{portalNames[portal]}</h1>
            <p>
              Staff onboarding is awaiting configuration. Contact your clinic administrator for access.
            </p>
            <Link href="/demo" className="button">
              Explore the fictional demo
            </Link>
          </section>
        )}
      </div>
    </PublicSite>
  );
}
