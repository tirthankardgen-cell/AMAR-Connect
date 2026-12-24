import { privatePage } from '@/server/http';
import { WorkspaceFrame } from '@/components/workspace-frame';
import { StaffProfile } from '@/components/staff-profile';
import { db } from '@/server/firebase';
export const metadata = { title: 'My account' };
export default async function Page() {
  const staff = await privatePage('/dashboard/profile');
  const sites = staff.sites.length
    ? await db().getAll(...staff.sites.map((id) => db().collection('sites').doc(id)))
    : [];
  const siteNames = Object.fromEntries(
    sites.filter((site) => site.exists).map((site) => [site.id, site.get('name')]),
  );
  return (
    <WorkspaceFrame staff={staff}>
      <StaffProfile initial={staff} siteNames={siteNames} />
    </WorkspaceFrame>
  );
}
