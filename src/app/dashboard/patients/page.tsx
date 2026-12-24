import { privatePage } from '@/server/http';
import { reviewRoles } from '@/lib/staff';
import { WorkspaceFrame } from '@/components/workspace-frame';
import { PatientDirectory } from '@/components/patient-directory';
export const metadata = { title: 'Patient directory' };
export default async function Page() {
  const staff = await privatePage('/dashboard/patients', reviewRoles);
  return (
    <WorkspaceFrame staff={staff}>
      <PatientDirectory />
    </WorkspaceFrame>
  );
}
