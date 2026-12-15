'use client';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ClipboardList,
  Home,
  LogOut,
  Menu,
  Shield,
  Stethoscope,
  UsersRound,
  X,
} from 'lucide-react';
import { portalNames, roleNames } from '@/lib/staff';
import { staffRequest } from '@/lib/staff-client';
import { useWorkspace } from './workspace-provider';
import { PatientNavigation } from './patient-navigation';
export function AppShell({ children }: { children: ReactNode }) {
  const { preview, staff, href, online } = useWorkspace(),
    path = usePathname();
  const patientPage = /^\/(?:demo|dashboard)\/patients\/[^/]+$/.test(path),
    [menu, setMenu] = useState(false),
    [error, setError] = useState('');
  const toggle = useRef<HTMLButtonElement>(null);
  const portal = staff ? portalNames[staff.role] : 'AMAR Connect';
  function close() {
    setMenu(false);
    if (menu) toggle.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!menu) return;
    const dismiss = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu(false);
        toggle.current?.focus();
      }
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [menu]);
  async function logout() {
    try {
      await staffRequest('/api/staff/session', undefined, 'DELETE');
      location.replace('/login');
    } catch {
      setError('Sign-out failed. Check your connection and retry.');
    }
  }
  const links = preview
    ? [
        { url: '/demo', label: 'Patient directory', Icon: UsersRound },
        { url: '/', label: 'Public website', Icon: ArrowLeft },
      ]
    : [
        { url: '/dashboard', label: 'Staff home', Icon: Home },
        ...(staff &&
        (staff.role === 'doctor' || staff.role === 'super_admin') &&
        staff.status === 'active'
          ? [{ url: href('/'), label: 'Patient directory', Icon: UsersRound }]
          : []),
        ...(staff?.role === 'super_admin'
          ? [{ url: '/dashboard/admin', label: 'Staff and access', Icon: Shield }]
          : []),
        ...(staff?.role === 'device_operator'
          ? [{ url: '/dashboard/operations', label: 'Intake and devices', Icon: ClipboardList }]
          : []),
        {
          url: '/dashboard/profile',
          label: staff?.role === 'doctor' ? 'My doctor profile' : 'My profile',
          Icon: Stethoscope,
        },
      ];
  return (
    <>
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="mobile-bar">
        <button
          ref={toggle}
          className="button"
          aria-controls="sidebar"
          aria-expanded={menu}
          aria-label="Toggle navigation"
          onClick={() => setMenu(!menu)}
        >
          {menu ? <X size={18} /> : <Menu size={18} />} Menu
        </button>
        <span className="mobile-portal">
          <Image src="/favicon.png" width={26} height={26} alt="" unoptimized />
          {portal}
        </span>
      </header>
      {menu && <button className="scrim" aria-label="Close navigation" onClick={close} />}
      <aside id="sidebar" className={'sidebar' + (menu ? ' open' : '')}>
        <Link className="brand" href={preview ? '/' : '/dashboard'} onNavigate={close}>
          <Image src="/app-icon-192.png" width={38} height={38} alt="" unoptimized />
          {portal}
        </Link>
        <nav aria-label={patientPage ? 'Patient record' : 'Workspace'}>
          {patientPage ? (
            <PatientNavigation close={close} />
          ) : (
            links.map(({ url, label, Icon }) => (
              <Link
                key={url}
                href={url}
                aria-current={path === url ? 'page' : undefined}
                className={'nav-item' + (path === url ? ' active' : '')}
                onNavigate={close}
              >
                <Icon size={17} />
                {label}
              </Link>
            ))
          )}
        </nav>
        <div className="sidebar-status">
          {preview ? (
            <span className="cloud-status">Sample data</span>
          ) : (
            <>
              <small>
                {staff?.name} · {staff && roleNames[staff.role]}
              </small>
              <button className="nav-item" onClick={logout}>
                <LogOut size={16} />
                Sign out
              </button>
              {error && <small role="alert">{error}</small>}
            </>
          )}
        </div>
      </aside>
      <div className="workspace">
        {preview && <div className="preview-notice">Fictional patient demonstration</div>}
        {!online && !preview && (
          <div className="preview-notice">Offline · Reconnect to refresh staff records</div>
        )}
        <main id="main-content" className="page" tabIndex={-1}>
          {children}
        </main>
        <footer className="workspace-footer">
          AMAR Connect <span>Automated Medical Assessment &amp; Recording</span>
        </footer>
      </div>
    </>
  );
}
