export const roles = ['super_admin', 'doctor', 'device_operator'] as const;
export type Role = (typeof roles)[number];
// Clinical staff open the patient directory. The super admin reviews any record
// for oversight; a doctor reads every registered patient. A grant for that
// doctor narrows one record's sections, visits and export. Owner direction,
// 15 December 2026.
export const reviewRoles: Role[] = ['doctor', 'super_admin'];
export const portalNames: Record<Role, string> = {
  doctor: 'AMAR Clinical', device_operator: 'AMAR Centre', super_admin: 'AMAR Command',
};
export const roleNames: Record<Role, string> = {
  super_admin: 'Super admin',
  doctor: 'Doctor',
  device_operator: 'Device operator',
};
export function signInPortal(requested: string | null, destination: string): Role {
  if (requested === 'admin' || (!requested && destination.startsWith('/dashboard/admin'))) return 'super_admin';
  if (requested === 'operator' || (!requested && destination.startsWith('/dashboard/operations'))) return 'device_operator';
  return 'doctor';
}
export const sections = ['profile', 'readings', 'care', 'transcripts', 'images'] as const;
export type Section = (typeof sections)[number];
export type DoctorProfile = { name: string; specialty: string; registration: string; council: string };
export type Staff = DoctorProfile & {
  uid: string;
  email: string;
  role: Role;
  status: 'pending' | 'active' | 'disabled';
  sites: string[];
  revision: number;
};
export type Grant = {
  id: string;
  patient: string;
  site: string;
  target: string;
  sections: Section[];
  visits: string[];
  allVisits: boolean;
  export: boolean;
  starts: number;
  expires: number;
  revoked: boolean;
  reference: string;
};
export class StaffError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function reject(status: number, code: string, message: string): never {
  throw new StaffError(status, code, message);
}
export function field(raw: unknown, label: string, limit = 120, optional = false): string {
  if (optional && raw == null) return '';
  if (
    typeof raw !== 'string' ||
    (!optional && !raw.trim()) ||
    /[\x00-\x1f\x7f]/.test(raw) ||
    [...raw.trim()].length > limit
  )
    reject(400, 'invalid', 'Enter a valid ' + label + ' (up to ' + limit + ' characters).');
  return raw.trim();
}
export function key(raw: unknown): string {
  if (
    typeof raw !== 'string' ||
    !raw.trim() ||
    raw === '.' ||
    raw === '..' ||
    /[\/\\\x00-\x1f\x7f]/.test(raw) ||
    raw.length > 256
  )
    reject(400, 'invalid', 'This identifier is invalid.');
  return raw;
}
export function keys(raw: unknown, max = 25): string[] {
  if (!Array.isArray(raw) || raw.length > max)
    reject(400, 'invalid', 'Review the selected identifiers.');
  return [...new Set(raw.map(key))];
}
export function emailAddress(raw: unknown): string {
  const email = field(raw, 'work email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) reject(400, 'invalid', 'Enter a valid work email.');
  return email;
}
export function doctorProfile(raw: Record<string, unknown>, role: Role): DoctorProfile {
  const name = field(raw.name, 'full name', 80);
  return role === 'doctor'
    ? {
        name,
        specialty: field(raw.specialty, 'specialty'),
        registration: field(raw.registration, 'registration number', 80),
        council: field(raw.council, 'registration authority'),
      }
    : { name, specialty: '', registration: '', council: '' };
}
export function privateDestination(raw: unknown): string {
  if (typeof raw !== 'string' || /[\\\r\n]/.test(raw)) return '/dashboard';
  try {
    const url = new URL(raw, 'https://workspace.invalid');
    return url.origin === 'https://workspace.invalid' &&
      (url.pathname === '/dashboard' || url.pathname.startsWith('/dashboard/'))
      ? url.pathname + url.search + url.hash
      : '/dashboard';
  } catch {
    return '/dashboard';
  }
}
export function eligible(grant: Grant, staff: Staff, now = Date.now()) {
  if (
    staff.status !== 'active' ||
    grant.revoked ||
    grant.starts > now ||
    now >= grant.expires
  )
    return false;
  if (staff.role === 'super_admin') return true;
  return (
    staff.role === 'doctor' &&
    staff.sites.includes(grant.site) &&
    (grant.target === 'staff:' + staff.uid || grant.target === 'site:' + grant.site)
  );
}
// How much of one patient record an account may read. `granted` keeps the
// grant's section and visit scope; `full` reads the whole registered record
// because the owner directed that approved clinical accounts are authorized to
// every patient. Export still requires an explicit grant, never `full`.
export function accessMode(staff: Staff, grants: Grant[]): 'denied' | 'full' | 'granted' {
  if (staff.status !== 'active') return 'denied';
  if (staff.role === 'super_admin') return 'full';
  if (staff.role !== 'doctor') return 'denied';
  return grants.length ? 'granted' : 'full';
}
// The receiver does not write a site on gateway sessions. An all-visits grant
// therefore covers the patient's whole history: attribute an unverified session
// to the only candidate site instead of hiding it. Limited grants stay scoped by
// the visit list checked in visitPermission.
export function recordSite(
  sites: string[],
  verified: Map<string, string>,
  allVisits: string[],
  session: string | null,
  source?: unknown,
) {
  const mapped = session ? verified.get(session) : undefined;
  if (source != null)
    return typeof source === 'string' && sites.includes(source) && (!mapped || mapped === source)
      ? source
      : undefined;
  if (mapped) return mapped;
  const candidates = [...new Set(allVisits)].filter((site) => sites.includes(site));
  return sites.length === 1 ? sites[0] : candidates.length === 1 ? candidates[0] : undefined;
}
export function visitPermission(
  grants: Grant[],
  site: string | undefined,
  session: string | null,
  section: Section,
  exporting = false,
) {
  return (
    !!site &&
    grants.some(
      (g) =>
        g.site === site &&
        g.sections.includes(section) &&
        (!exporting || g.export) &&
        (g.allVisits || (session !== null && g.visits.includes(session))),
    )
  );
}
