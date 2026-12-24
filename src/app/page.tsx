import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { RestoreStaff } from '@/components/workspace-provider';
import { PublicHome } from '@/components/public-site';
import { pageMetadata, SITE_DESCRIPTION } from '@/lib/site-metadata';
import { requireSession, SESSION_COOKIE } from '@/server/staff';
export const metadata = pageMetadata('Field health screening', SITE_DESCRIPTION, '/');
export default async function Home({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  if ((await searchParams).view === 'preview') redirect('/demo');
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value;
  if (cookie && (await requireSession(cookie).catch(() => null))) redirect('/dashboard');
  return <><RestoreStaff /><PublicHome /></>;
}
