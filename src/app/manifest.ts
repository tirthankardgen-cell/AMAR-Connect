import type { MetadataRoute } from 'next';
import { PLATFORM_NAME, SITE_DESCRIPTION, THEME_COLOR } from '@/lib/site-metadata';

export default function manifest(): MetadataRoute.Manifest {
  return { name: PLATFORM_NAME, short_name: PLATFORM_NAME, description: SITE_DESCRIPTION,
    start_url: '/', display: 'standalone', background_color: '#ffffff', theme_color: THEME_COLOR,
    icons: [{ src: '/app-icon-192.png?v=20261224', sizes: '192x192', type: 'image/png' },
      { src: '/app-icon-512.png?v=20261224', sizes: '512x512', type: 'image/png' }] };
}
