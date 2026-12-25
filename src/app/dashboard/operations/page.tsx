import { privatePage } from '@/server/http';
import { intakeRoles } from '@/lib/staff';
import { cachedOperations } from '@/server/operations';
import { WorkspaceFrame } from '@/components/workspace-frame';
import { StaffOperations } from '@/components/staff-operations';
export const metadata = { title: 'Intake & devices' };
export default async function Page() {
  const staff = await privatePage('/dashboard/operations', intakeRoles);
  return (
    <WorkspaceFrame staff={staff}>
      <StaffOperations initial={await cachedOperations(staff)} />
    </WorkspaceFrame>
  );
}
