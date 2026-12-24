import { privatePage } from '@/server/http';
import { adminOverview } from '@/server/administration';
import { WorkspaceFrame } from '@/components/workspace-frame';
import { StaffAdmin } from '@/components/staff-admin';
const titles = { staff: 'Team & access', grants: 'Patient access', sites: 'Sites & devices', audit: 'Activity log' };
export async function generateMetadata({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const tab = (await searchParams).tab;
  return { title: tab === 'grants' || tab === 'sites' || tab === 'audit' ? titles[tab] : titles.staff };
}
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string; patient?: string }> }) {
  const { tab, patient } = await searchParams;
  const query = new URLSearchParams();
  if (tab && Object.hasOwn(titles, tab)) query.set('tab', tab);
  if (tab === 'grants' && typeof patient === 'string') query.set('patient', patient);
  const staff = await privatePage('/dashboard/admin' + (query.size ? '?' + query : ''), 'super_admin');
  return (
    <WorkspaceFrame staff={staff}>
      <StaffAdmin actor={staff.uid} initial={await adminOverview()} />
    </WorkspaceFrame>
  );
}
