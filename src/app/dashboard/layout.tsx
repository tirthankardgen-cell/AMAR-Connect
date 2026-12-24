export const dynamic = 'force-dynamic';
export const metadata = {
  title: { default: 'Staff workspace', template: '%s | AMAR Connect' },
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
};
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return children;
}
