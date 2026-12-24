import { privatePage } from '@/server/http';
import { operations } from '@/server/operations';
import { WorkspaceFrame } from '@/components/workspace-frame';
import { StaffOperations } from '@/components/staff-operations';
export const metadata = { title: 'Intake & devices' };
export default async function Page() {
  const staff = await privatePage('/dashboard/operations', 'device_operator');
  return (
    <WorkspaceFrame staff={staff}>
      <StaffOperations initial={await operations(staff)} />
    </WorkspaceFrame>
  );
}
