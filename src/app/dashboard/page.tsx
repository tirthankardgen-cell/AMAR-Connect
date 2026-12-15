import Link from 'next/link';
import { privatePage } from '@/server/http';
import { WorkspaceFrame } from '@/components/workspace-frame';
import { portalNames } from '@/lib/staff';
import { PatientDirectory } from '@/components/patient-directory';
export default async function Dashboard() {
  const staff = await privatePage('/dashboard');
  return (
    <WorkspaceFrame staff={staff}>
      {staff.role === 'doctor' && staff.status === 'active' ? (
        <PatientDirectory />
      ) : (
        <section className="staff-page">
          <h1>{portalNames[staff.role]}</h1>
          <p>
            {staff.name} · {staff.email}
          </p>
          {staff.status === 'pending' ? (
            <div className="surface staff-card">
              <h2>Profile awaiting review</h2>
              <p>An administrator will verify your professional details and clinic scope.</p>
              <Link className="button primary" href="/dashboard/profile">
                View my profile
              </Link>
            </div>
          ) : (
            <div className="surface staff-card">
              <h2>{staff.role === 'super_admin' ? 'Staff and access' : 'Intake and devices'}</h2>
              <p>
                {staff.role === 'super_admin'
                  ? 'Invite doctors, review professional profiles, manage clinics, devices and patient grants, and open any authorized clinical record.'
                  : 'Register patients for an assigned clinic, update intake details and check device status.'}
              </p>
              <div className="form-actions">
                <Link
                  className="button primary"
                  href={staff.role === 'super_admin' ? '/dashboard/admin' : '/dashboard/operations'}
                >
                  {staff.role === 'super_admin' ? 'Manage staff and access' : 'Open intake'}
                </Link>
                {staff.role === 'super_admin' && (
                  <Link className="button" href="/dashboard/patients">
                    Open patient directory
                  </Link>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </WorkspaceFrame>
  );
}
