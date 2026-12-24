import { notFound } from 'next/navigation';
import { PatientDetail } from '@/components/patient-detail';
import { previewPatients } from '@/lib/preview';
import { recordTitle } from '@/lib/patient-history';
export async function generateMetadata({ searchParams }: { searchParams: Promise<{ section?: string }> }) {
  return { title: recordTitle((await searchParams).section) + ' · Demo' };
}
export default async function DemoPatient({ params }: { params: Promise<{ patientId: string }> }) {
  const { patientId } = await params;
  if (!previewPatients.some((p) => p.id === patientId)) notFound();
  return <PatientDetail patientId={patientId} />;
}
