/**
 * 局域网 H5 页头那枚标志：折带（三角头 + 「U」形折回 + 圆头竖笔收尾）。
 *
 * 与桌面端 `src/components/Logo.tsx`、设计源 `public/logo.svg` 是同一份几何。颜色不写死：
 * 所有渐变都以 `currentColor` 为墨（color-mix 调深浅），具体颜色由页面给——
 * `.logo-icon svg { color: var(--primary) }`，跟着这个 H5 自己的强调色走。
 *
 * 为什么单独成文件：这段标记纯粹是静态 SVG，塞回 `mobileHtml.ts` 那个已经很长的模板
 * 字符串里只会把那个文件继续推高（体积预警线 700 行）；拆出来之后「页面怎么拼」与
 * 「标志长什么样」各归各。渐变 id 统一加 `lan-` 前缀，避开同页撞名。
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
