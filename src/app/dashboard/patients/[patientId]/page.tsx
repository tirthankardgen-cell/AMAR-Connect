import { privatePage } from '@/server/http';
import { reviewRoles } from '@/lib/staff';
import { WorkspaceFrame } from '@/components/workspace-frame';
import { PatientDetail } from '@/components/patient-detail';
export const metadata = { title: 'Patient record' };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ patientId: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { patientId } = await params,
    { section } = await searchParams;
  const staff = await privatePage(
    '/dashboard/patients/' +
      encodeURIComponent(patientId) +
      (section ? '?section=' + encodeURIComponent(section) : ''),
    reviewRoles,
  );
  return (
    <WorkspaceFrame staff={staff}>
      <PatientDetail patientId={patientId} />
    </WorkspaceFrame>
  );
}
