import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/manrope';
import './globals.css';
import { pageMetadata, PLATFORM_NAME, SITE_DESCRIPTION, SITE_URL, THEME_COLOR } from '@/lib/site-metadata';
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  openGraph: pageMetadata('Field health screening', SITE_DESCRIPTION, '/').openGraph,
  twitter: pageMetadata('Field health screening', SITE_DESCRIPTION, '/').twitter,
  icons: { shortcut: '/favicon.png?v=20261224' },
  title: { default: PLATFORM_NAME, template: `%s | ${PLATFORM_NAME}` },
  description: SITE_DESCRIPTION,
  applicationName: PLATFORM_NAME,
  manifest: '/manifest.webmanifest',
};
export const viewport: Viewport = { themeColor: THEME_COLOR, colorScheme: 'light' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
