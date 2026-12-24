import type { Metadata } from 'next';

export const SITE_URL = 'https://amar-connect.vercel.app';
export const PROJECT_NAME = 'AMAR — Automated Medical Assessment & Recording';
export const PLATFORM_NAME = 'AMAR Connect';
export const THEME_COLOR = '#113439';
export const SITE_DESCRIPTION = 'AMAR Connect brings offline field screening, ECG traces, visit transcripts and patient reports together for clinical review.';
export function pageMetadata(title: string, description: string, path: string): Metadata {
  const socialTitle = `${title} | ${PLATFORM_NAME}`;
  const image = { url: '/social-preview.png?v=20261224', width: 1200, height: 630,
    alt: 'AMAR Connect · Field screening and connected care' };
  return { title: { absolute: socialTitle }, description, alternates: { canonical: path },
    openGraph: { type: 'website', locale: 'en_IN', siteName: PLATFORM_NAME, title: socialTitle,
      description, url: path, images: [image] },
    twitter: { card: 'summary_large_image', title: socialTitle, description, images: [image] } };
}
