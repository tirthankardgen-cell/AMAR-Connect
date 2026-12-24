import Link from 'next/link';
import { ArrowRight, Building2, ClipboardPlus, ShieldCheck, UserRound, UsersRound } from 'lucide-react';
import { privatePage } from '@/server/http';
import { WorkspaceFrame } from '@/components/workspace-frame';
import { RecentMeasurements } from '@/components/patient-directory';
import { staffTitle, staffTitles } from '@/lib/staff';

export const metadata = { title: 'Workspace overview' };

export default async function Dashboard() {
  const staff = await privatePage('/dashboard');
  const pending = staff.status === 'pending';
  const admin = staff.role === 'super_admin';
  const clinical = staff.role === 'doctor' || admin;
  const actions = [
    ...(pending ? [] : clinical ? [
      { href: '/dashboard/patients', icon: UsersRound, label: 'Find a patient', detail: 'Review measurements, transcripts and reports.' },
      ...(admin ? [
        { href: '/dashboard/admin', icon: ShieldCheck, label: 'Manage the team', detail: 'Review access requests and clinic assignments.' },
        { href: '/dashboard/admin?tab=sites', icon: Building2, label: 'Manage sites', detail: 'Set up clinics and assign devices.' },
        { href: '/dashboard/operations', icon: ClipboardPlus, label: 'Intake & devices', detail: 'Register patients, update details or attach images.' },
      ] : []),
    ] : [
      { href: '/dashboard/operations', icon: ClipboardPlus, label: 'Start intake', detail: 'Register patients, update details or attach images.' },
      { href: '/dashboard/operations#devices', icon: Building2, label: 'Check devices', detail: 'View device status at your assigned sites.' },
    ]),
    ...(!admin || pending ? [
      { href: '/dashboard/profile', icon: UserRound, label: 'View my account', detail: 'Review contact details and clinic assignments.' },
    ] : []),
  ];
  return (
    <WorkspaceFrame staff={staff}>
      <section className="staff-page">
        <div className="page-heading">
          <div><h1>Overview</h1><p>{staff.name} · {staffTitles[staffTitle(staff)]}</p></div>
        </div>
        {pending && <div className="surface staff-card request-status" role="status">
          <ShieldCheck size={26}/><h2>{staff.byRequest ? 'Request sent' : 'Profile awaiting review'}</h2>
          <p>Your administrator will review your access to {staff.role === 'doctor' ? 'clinical records' : 'patient intake'}.
            This page updates automatically after approval.</p>
        </div>}
        <div className="overview-links">
          {actions.map(({ href, icon: Icon, label, detail }) =>
            <Link className="surface" href={href} key={href}>
              <Icon size={22}/><ArrowRight size={17}/>
              <h2>{label}</h2><p>{detail}</p>
            </Link>)}
        </div>
        {!pending && clinical && <RecentMeasurements/>}
      </section>
    </WorkspaceFrame>
  );
}
