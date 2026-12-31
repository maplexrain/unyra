/**
 * Brand artwork geometry and URL for the Unyra logo (public/logo.svg, a 1024×1024 square canvas
 * with transparent margins around the visible mark).
 *
 * The app UI and runtime shell icon use the SVG as an alpha mask filled with the theme accent
 * (styles/brand-logo.css, lib/appIcon.ts), so they follow theme/custom accent colors; the static
 * vector/bitmaps keep the original indigo artwork for the installer, favicon, README and LAN page.
 * `BRAND_LOGO_CROP` is in source pixels (7:6 aspect with a small margin around the ink); CSS mirrors
 * these numbers so `Logo`'s `size` keeps meaning the visible mark height.
 *
 * The URL stays relative so it resolves next to index.html: dist/logo.svg under Electron's
 * file:// build (Vite copies public/ into dist/) and /logo.svg from the dev server page root.
 */
export const BRAND_LOGO_URL = './logo.svg'

export const BRAND_LOGO_CROP = {
  x: 176,
  y: 220,
  w: 672,
  h: 576,
  source: 1024,
} as const
