'use client';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Menu,
  Shield,
  CircleUserRound,
  UsersRound,
  X,
} from 'lucide-react';
import { portalNames, staffTitles, staffTitle } from '@/lib/staff';
import { signOutStaff } from '@/lib/staff-client';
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
      await signOutStaff();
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
        { url: '/dashboard', label: 'Overview', Icon: LayoutDashboard },
        ...(staff &&
        (staff.role === 'doctor' || staff.role === 'super_admin') &&
        staff.status === 'active'
          ? [{ url: href('/'), label: 'Patient directory', Icon: UsersRound }]
          : []),
        ...(staff?.role === 'super_admin' && staff.status === 'active'
          ? [{ url: '/dashboard/admin', label: 'Team & access', Icon: Shield }]
          : []),
        ...(staff &&
        (staff.role === 'device_operator' || staff.role === 'super_admin') &&
        staff.status === 'active'
          ? [{ url: '/dashboard/operations', label: 'Intake & devices', Icon: ClipboardList }]
          : []),
        {
          url: '/dashboard/profile',
          label: 'My account',
          Icon: CircleUserRound,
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
          <Image src="/favicon.png?v=20261224" width={26} height={26} loading="lazy" alt="" />
          {portal}
        </span>
      </header>
      {menu && <button className="scrim" aria-label="Close navigation" onClick={close} />}
      <aside id="sidebar" className={'sidebar' + (menu ? ' open' : '')}>
        <Link className="brand" href={preview ? '/' : '/dashboard'} onNavigate={close}>
          <Image src="/app-icon-192.png?v=20261224" width={38} height={38} loading="lazy" alt="" />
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
            <Link className="nav-item" href="/login"><CircleUserRound size={17}/>Staff sign in</Link>
          ) : (
            <>
              <small>
                <strong>{staff?.name}</strong>{staff && staffTitles[staffTitle(staff)]}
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
        {preview && <div className="preview-notice">Demo workspace · All patient records are fictional</div>}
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
