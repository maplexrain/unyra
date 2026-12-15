/**
 * The mark in the LAN H5 page header: a folded ribbon (triangular head + 'U'-shaped fold-back +
 * rounded vertical stroke finishing it off).
 *
 * Same geometry as the desktop `src/components/Logo.tsx` and design source `public/logo.svg`. Color
 * is not hardcoded: every gradient uses `currentColor` as ink (color-mix adjusts lightness), and the
 * actual color comes from the page — `.logo-icon svg { color: var(--primary) }`, following this H5's
 * own accent color.
 *
 * Why a standalone file: this mark is pure static SVG; stuffing it back into the already long
 * template string in `mobileHtml.ts` would only push that file past its size warning line (700
 * lines). The split separates "how the page is assembled" from "what the mark looks like". Gradient
 * ids carry the `lan-` prefix to avoid name collisions on the same page.
 */
export const BRAND_MARK_SVG = `
        <svg viewBox="80 65 440 270" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="lan-ribbon" x1="120" y1="90" x2="460" y2="305" gradientUnits="userSpaceOnUse">
              <stop offset="0%" style="stop-color:color-mix(in srgb, currentColor 66%, #fff)"/>
              <stop offset="45%" style="stop-color:currentColor"/>
              <stop offset="100%" style="stop-color:color-mix(in srgb, currentColor 74%, #000)"/>
            </linearGradient>
            <linearGradient id="lan-head" x1="148" y1="86" x2="148" y2="144" gradientUnits="userSpaceOnUse">
              <stop offset="0%" style="stop-color:color-mix(in srgb, currentColor 58%, #fff)"/>
              <stop offset="100%" style="stop-color:color-mix(in srgb, currentColor 84%, #fff)"/>
            </linearGradient>
            <linearGradient id="lan-ycap" x1="456" y1="114" x2="456" y2="195" gradientUnits="userSpaceOnUse">
              <stop offset="0%" style="stop-color:currentColor"/>
              <stop offset="100%" style="stop-color:color-mix(in srgb, currentColor 80%, #000)"/>
            </linearGradient>
            <linearGradient id="lan-fold" x1="230" y1="122" x2="326" y2="248" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#000000" stop-opacity="0.34"/><stop offset="50%" stop-color="#000000" stop-opacity="0.14"/><stop offset="100%" stop-color="#000000" stop-opacity="0"/>
            </linearGradient>
          </defs>
          <path d="M 456 188 L 456 122" fill="none" stroke="url(#lan-ycap)" stroke-width="36"/>
          <path d="M 324 292 C 338 300, 356 304, 378 304 C 424 304, 456 276, 456 236 L 456 188 A 30 30 0 0 1 396 188 L 396 148 A 30 30 0 0 0 336 148 L 336 230 C 336 248, 324 254, 315 236 L 261 132 C 250 112, 226 116, 226 142 L 226 222 A 39 39 0 0 1 148 222 L 148 134" fill="none" stroke="url(#lan-ribbon)" stroke-width="36" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M 244 123 C 251 122, 257 125, 261 132 L 315 236 C 321 248, 329 250, 334 242" fill="none" stroke="url(#lan-fold)" stroke-width="36" stroke-linejoin="round"/>
          <polygon points="148,88 115,144 181,144" fill="url(#lan-head)"/>
        </svg>
`
