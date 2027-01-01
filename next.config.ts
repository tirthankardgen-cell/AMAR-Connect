import type { NextConfig } from 'next';
const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  devIndicators: { position: 'bottom-right' },
  images: {
    formats: ['image/webp'],
    qualities: [75, 82, 85],
    localPatterns: [
      { pathname: '/**', search: '' },
      { pathname: '/**', search: '?v=20261224' },
    ],
  },
  async headers() {
    return [
      {
        source: '/login',
        headers: [{ key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' }],
      },
      {
        source: '/:area(dashboard|patients|login)/:path*',
        headers: [
          { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
    ];
  },
};
export default config;
