import { privatePage } from '@/server/http';
import { reviewRoles } from '@/lib/staff';
import { WorkspaceFrame } from '@/components/workspace-frame';
import { PatientDetail } from '@/components/patient-detail';
import { recordTitle } from '@/lib/patient-history';
export async function generateMetadata({ searchParams }: { searchParams: Promise<{ section?: string }> }) {
  return { title: recordTitle((await searchParams).section) };
}
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ patientId: string }>;
  searchParams: Promise<{ section?: string; edit?: string }>;
}) {
  const { patientId } = await params,
    { section, edit } = await searchParams;
  const staff = await privatePage(
    '/dashboard/patients/' +
      encodeURIComponent(patientId) +
      (section ? '?section=' + encodeURIComponent(section) : ''),
    reviewRoles,
  );
  return (
    <WorkspaceFrame staff={staff}>
      <PatientDetail patientId={patientId} edit={edit === '1'} />
    </WorkspaceFrame>
  );
}
