/**
 * 应用标志：一枚折带（三角头 + 「U」形折回 + 圆头竖笔收尾），**内联 SVG**。
 *
 * 为什么内联而不是贴 public/logo.png：位图里的颜色是烤死的，而这一枚要跟着主题换色；
 * 内联之后颜色走 CSS 的 `color`（见 styles/theme.css 的 `.moji-logo`），一张图吃满所有主题，
 * 也不用为 20px 的顶栏重采样一张 256² 的 PNG（描边会糊）。
 *
 * 颜色只有一个源：`currentColor`。下面四个渐变全是它的明暗衍生（color-mix 拿 currentColor
 * 调深浅），所以「主题强调色变了」这件事在这里不需要任何代码——CSS 给一层 color，整枚跟着走。
 *
 * 尺寸口径：`size` 是**高度**，宽度按原稿比例（440:270 ≈ 1.63）算出来——
 * 这枚标志是横长的字标，塞进正方形会缩得很小。需要方形的地方（关于页那类徽章底板）
 * 由调用方给高度的同时把宽度放开，见 LoginPage / AboutPanel 的底板。
 *
 * 路径与 public/logo.svg 同源：那份是设计源，多了「正方形画布 + 居中留白」这一层
 * （npm run icons 从它光栅化 favicon / 通知用的 logo.png、任务栏 / 托盘用的圆角底板
 * logo-badge.png，以及安装包图标；壳上那枚再由 lib/appIcon 把默认印章红替换成当前强调色）；
 * 这里用原稿坐标，不带留白。形状改动时两处同步。
 */

import { t } from '../i18n'

/** 原稿画布（viewBox 见 public/logo.svg 的“原稿”说明）：宽高比就是这枚标志的固有比例 */
const MARK = { x: 80, y: 65, w: 440, h: 270 } as const

/** 以 currentColor 为墨，向白（提亮）或黑（压深）兑 pct 的百分比，得到同一色相的另一档 */
const mix = (pct: number, toward: '#fff' | '#000') => `color-mix(in srgb, currentColor ${pct}%, ${toward})`

export default function Logo({ size = 36 }: { size?: number }) {
  const width = Math.round((size * MARK.w) / MARK.h)
  return (
    <svg
      viewBox={`${MARK.x} ${MARK.y} ${MARK.w} ${MARK.h}`}
      width={width}
      height={size}
      role="img"
      aria-label={t('归一标志')}
      className="moji-logo shrink-0 select-none"
    >
      {/*
        defs 的 id 在多实例并存时（顶栏 + 空状态）会重复，但四份渐变的定义完全一样，
        url(#…) 解析到哪一份都是同一个颜色——所以不为此上 useId。
      */}
      <defs>
        {/* 主带：起笔偏亮 → 中段本色 → 收笔压深 */}
        <linearGradient id="uny-ribbon-grad" x1="120" y1="90" x2="460" y2="305" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: mix(66, '#fff') }} />
          <stop offset="45%" style={{ stopColor: 'currentColor' }} />
          <stop offset="100%" style={{ stopColor: mix(74, '#000') }} />
        </linearGradient>
        {/* 三角头：整枚最亮的一笔，仍是同一个色相 */}
        <linearGradient id="uny-head-grad" x1="148" y1="86" x2="148" y2="144" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: mix(58, '#fff') }} />
          <stop offset="100%" style={{ stopColor: mix(84, '#fff') }} />
        </linearGradient>
        {/* 收尾竖笔：本色 → 略深 */}
        <linearGradient id="uny-ycap-grad" x1="456" y1="114" x2="456" y2="195" gradientUnits="userSpaceOnUse">
          <stop offset="0%" style={{ stopColor: 'currentColor' }} />
          <stop offset="100%" style={{ stopColor: mix(80, '#000') }} />
        </linearGradient>
        {/* 折角内侧的影：纯黑半透明，不掺色相，任何主题下都只是「这里折进去了」 */}
        <linearGradient id="uny-fold-shadow" x1="230" y1="122" x2="326" y2="248" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#000" stopOpacity={0.34} />
          <stop offset="50%" stopColor="#000" stopOpacity={0.14} />
          <stop offset="100%" stopColor="#000" stopOpacity={0} />
        </linearGradient>
      </defs>
      {/* 竖直的那一笔：收尾的圆头 */}
      <path d="M 456 188 L 456 122" fill="none" stroke="url(#uny-ycap-grad)" strokeWidth="36" strokeLinecap="butt" />
      {/* 主带：一进一出两个折角，宽度 36 与头部的三角同口径 */}
      <path
        d="M 324 292 C 338 300, 356 304, 378 304 C 424 304, 456 276, 456 236 L 456 188 A 30 30 0 0 1 396 188 L 396 148 A 30 30 0 0 0 336 148 L 336 230 C 336 248, 324 254, 315 236 L 261 132 C 250 112, 226 116, 226 142 L 226 222 A 39 39 0 0 1 148 222 L 148 134"
        fill="none"
        stroke="url(#uny-ribbon-grad)"
        strokeWidth="36"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* 折角内侧的影：只有它能让「这条带子折过去了」读出来 */}
      <path
        d="M 244 123 C 251 122, 257 125, 261 132 L 315 236 C 321 248, 329 250, 334 242"
        fill="none"
        stroke="url(#uny-fold-shadow)"
        strokeWidth="36"
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
      {/* 顶端三角头（起笔） */}
      <polygon points="148,88 115,144 181,144" fill="url(#uny-head-grad)" />
    </svg>
  )
}
