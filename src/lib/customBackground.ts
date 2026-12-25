/**
 * Global image background and slideshow configuration.
 *
 * Part of appearance settings, stored in the user's setting.yaml, following the user's config.
 * Provides preset album, custom album management, local image and URL import, display strategy
 * (cover/contain/repeat/center), blur and mask adjustment, and a translucent frosted-glass UI.
 *
 * **The config stores only references, not image bytes** (the user's discipline, same as avatars):
 * - `asset:bg-1730000000000.png` — a user-uploaded image in `{user}/assets/` (see user/assets);
 * - `preset:preset-xuan` — a built-in wallpaper, whose body is the SVG constant in this file;
 * - `https://…` — an external link.
 *
 * Earlier uploads were read by FileReader into data URLs written straight into the config; a few
 * photos grew setting.yaml to several MB and had to be parsed whole on every launch. Built-in
 * wallpapers were worse: already in code, yet the config kept **another copy** — after the wallpaper
 * changed, old users' config still held the old one. Now both sides keep only one reference.
 */

import { t } from '../i18n'

export type BackgroundFit = 'cover' | 'contain' | 'center' | 'repeat'
export type SlideshowOrder = 'sequence' | 'random'

export interface BackgroundImageItem {
  id: string
  name: string
  /** Image reference: `asset:` / `preset:` / `http(s):` (see file header); never stores image bytes */
  url: string
  isPreset?: boolean
}

export interface BackgroundGroup {
  id: string
  name: string
  images: BackgroundImageItem[]
  isPreset?: boolean
}

export interface CustomBackgroundConfig {
  /** Whether the global image background is enabled */
  enabled: boolean
  /** Mode: single image or image-group slideshow */
  mode: 'single' | 'slideshow'
  /** Selected image URL in single-image mode */
  singleImageUrl: string
  /** Currently active group ID in the slideshow */
  activeGroupId: string
  /** All groups (preset and custom) */
  groups: BackgroundGroup[]
  /** Slideshow switch interval (seconds) */
  slideshowInterval: number
  /** Slideshow playback order */
  slideshowOrder: SlideshowOrder
  /** Image fill mode */
  fit: BackgroundFit
  /** Background Gaussian blur radius (px, 0~30) */
  blur: number
  /** UI surface opacity (%, 50~95) — lower UI color opacity to show the background through */
  uiOpacity: number
  /** Background mask strength (deprecated) */
  dim?: number
}

/* ---------- Built-in art wallpaper presets (offline lightweight vector SVG, no network) ---------- */

/** 1. Antique rice-paper texture */
const SVG_XUAN_PAPER = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
  <defs>
    <radialGradient id="paperGlow" cx="50%" cy="45%" r="65%">
      <stop offset="0%" stop-color="#faf5ea"/>
      <stop offset="60%" stop-color="#f2ead7"/>
      <stop offset="100%" stop-color="#e8debe"/>
    </radialGradient>
    <filter id="paperFiber" x="0%" y="0%" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="4" result="noise"/>
      <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0.08 0" result="colored"/>
      <feBlend mode="multiply" in="SourceGraphic" in2="colored"/>
    </filter>
  </defs>
  <rect width="800" height="600" fill="url(#paperGlow)"/>
  <rect width="800" height="600" fill="none" filter="url(#paperFiber)"/>
  <circle cx="680" cy="120" r="45" fill="#a8432f" opacity="0.06"/>
  <circle cx="680" cy="120" r="38" fill="none" stroke="#a8432f" stroke-width="1.5" opacity="0.12"/>
</svg>
`)}`

/** 2. Ink-wash mountains */
const SVG_INK_MOUNTAINS = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <defs>
    <linearGradient id="skyGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2c3038"/>
      <stop offset="45%" stop-color="#3d434d"/>
      <stop offset="70%" stop-color="#606670"/>
      <stop offset="100%" stop-color="#8a8e94"/>
    </linearGradient>
    <linearGradient id="m1" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#181a1f" stop-opacity="0.95"/>
      <stop offset="100%" stop-color="#282c34" stop-opacity="0.8"/>
    </linearGradient>
    <linearGradient id="m2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#363c45" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="#4e5663" stop-opacity="0.6"/>
    </linearGradient>
    <linearGradient id="m3" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#555d69" stop-opacity="0.6"/>
      <stop offset="100%" stop-color="#7a828f" stop-opacity="0.3"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="800" fill="url(#skyGrad)"/>
  <circle cx="950" cy="220" r="55" fill="#f4ebd9" opacity="0.75"/>
  <path d="M0 500 Q 250 360, 500 480 T 950 420 T 1200 470 L 1200 800 L 0 800 Z" fill="url(#m3)"/>
  <path d="M0 560 Q 300 430, 650 540 T 1100 500 T 1200 530 L 1200 800 L 0 800 Z" fill="url(#m2)"/>
  <path d="M0 640 Q 200 520, 480 620 T 920 590 T 1200 660 L 1200 800 L 0 800 Z" fill="url(#m1)"/>
</svg>
`)}`

/** 3. Misty bamboo grove */
const SVG_BAMBOO_MIST = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <defs>
    <linearGradient id="bambooBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1f2923"/>
      <stop offset="50%" stop-color="#2d3b33"/>
      <stop offset="100%" stop-color="#415347"/>
    </linearGradient>
    <linearGradient id="stalk" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#3d5244"/>
      <stop offset="50%" stop-color="#607d6b"/>
      <stop offset="100%" stop-color="#2d3e33"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="800" fill="url(#bambooBg)"/>
  <g opacity="0.45">
    <rect x="120" y="0" width="16" height="800" fill="url(#stalk)"/>
    <rect x="280" y="0" width="22" height="800" fill="url(#stalk)"/>
    <rect x="460" y="0" width="14" height="800" fill="url(#stalk)"/>
    <rect x="740" y="0" width="26" height="800" fill="url(#stalk)"/>
    <rect x="920" y="0" width="18" height="800" fill="url(#stalk)"/>
    <rect x="1080" y="0" width="15" height="800" fill="url(#stalk)"/>
  </g>
  <g opacity="0.25">
    <rect x="60" y="0" width="10" height="800" fill="#a4b8ab"/>
    <rect x="390" y="0" width="12" height="800" fill="#a4b8ab"/>
    <rect x="620" y="0" width="9" height="800" fill="#a4b8ab"/>
    <rect x="850" y="0" width="14" height="800" fill="#a4b8ab"/>
  </g>
  <ellipse cx="600" cy="700" rx="650" ry="200" fill="#2d3e33" opacity="0.65"/>
</svg>
`)}`

/** 4. Indigo distant peaks */
const SVG_INDIGO_PEAKS = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <defs>
    <linearGradient id="indigoBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#141d2b"/>
      <stop offset="50%" stop-color="#1e2d42"/>
      <stop offset="100%" stop-color="#344866"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="800" fill="url(#indigoBg)"/>
  <circle cx="280" cy="240" r="70" fill="#f7d9a0" opacity="0.6"/>
  <path d="M0 480 Q 220 320, 520 460 T 980 400 T 1200 480 L 1200 800 L 0 800 Z" fill="#253752" opacity="0.75"/>
  <path d="M0 580 Q 360 440, 720 560 T 1200 540 L 1200 800 L 0 800 Z" fill="#182436" opacity="0.9"/>
  <path d="M0 680 Q 240 580, 580 660 T 1200 640 L 1200 800 L 0 800 Z" fill="#0e1622"/>
</svg>
`)}`

/** 5. Dawn glow */
const SVG_SERENE_DAWN = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <defs>
    <linearGradient id="dawnBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#36394d"/>
      <stop offset="40%" stop-color="#6b5b6e"/>
      <stop offset="75%" stop-color="#b8837e"/>
      <stop offset="100%" stop-color="#e4b39b"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="800" fill="url(#dawnBg)"/>
  <circle cx="600" cy="520" r="130" fill="#ffeedd" opacity="0.55"/>
  <ellipse cx="600" cy="740" rx="700" ry="160" fill="#36394d" opacity="0.65"/>
</svg>
`)}`

/** 6. Starry night reading */
const SVG_STARRY_NIGHT = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <defs>
    <radialGradient id="nebula" cx="60%" cy="40%" r="55%">
      <stop offset="0%" stop-color="#2a2342"/>
      <stop offset="50%" stop-color="#171826"/>
      <stop offset="100%" stop-color="#0d0e17"/>
    </radialGradient>
  </defs>
  <rect width="1200" height="800" fill="url(#nebula)"/>
  <g fill="#ffffff" opacity="0.65">
    <circle cx="150" cy="90" r="1.5"/><circle cx="280" cy="180" r="1"/><circle cx="420" cy="70" r="2"/>
    <circle cx="560" cy="210" r="1"/><circle cx="700" cy="110" r="1.8"/><circle cx="830" cy="160" r="1.2"/>
    <circle cx="950" cy="80" r="1.5"/><circle cx="1080" cy="220" r="2"/><circle cx="340" cy="310" r="1.4"/>
    <circle cx="620" cy="290" r="1.2"/><circle cx="880" cy="340" r="1.6"/><circle cx="180" cy="420" r="1"/>
  </g>
</svg>
`)}`

export const PRESET_IMAGES: BackgroundImageItem[] = [
  { id: 'preset-xuan', name: 'Antique rice paper', url: SVG_XUAN_PAPER, isPreset: true },
  { id: 'preset-ink', name: 'Ink wash landscape', url: SVG_INK_MOUNTAINS, isPreset: true },
  { id: 'preset-bamboo', name: 'Misty bamboo grove', url: SVG_BAMBOO_MIST, isPreset: true },
  { id: 'preset-indigo', name: 'Distant indigo hills', url: SVG_INDIGO_PEAKS, isPreset: true },
  { id: 'preset-dawn', name: 'Morning glow', url: SVG_SERENE_DAWN, isPreset: true },
  { id: 'preset-starry', name: 'Starry night reading', url: SVG_STARRY_NIGHT, isPreset: true },
]

export const PRESET_WALLPAPERS = PRESET_IMAGES

/* ---------- Image references: the config stores only addresses ---------- */

/**
 * Reference prefix for built-in wallpapers: `preset:preset-xuan`.
 *
 * Why even built-in wallpapers go through a reference: it already lives in this file (the
 * PRESET_IMAGES url); keeping another copy in the config adds a piece of **expiring data** — once
 * the SVG is tuned nicer, old users' config still holds the old one, and no one knows which to
 * trust. With an id reference, the wallpaper follows the code, and that short string in the
 * config can't be mistaken for a user-uploaded image.
 */
export const PRESET_SCHEME = 'preset:'

/** Built-in wallpaper id → its address in the config */
export function presetRef(id: string): string {
  return PRESET_SCHEME + id
}

/** `preset:xxx` → id; null if unrecognized (not a reference, or no such wallpaper) */
export function presetIdOf(v: string): string | null {
  if (!v.startsWith(PRESET_SCHEME)) return null
  const id = v.slice(PRESET_SCHEME.length)
  return PRESET_IMAGES.some((p) => p.id === id) ? id : null
}

/** `preset:xxx` → the data URL of that built-in wallpaper (vector constant, the constant itself is the body) */
export function presetSrcOf(v: string): string | null {
  const id = presetIdOf(v)
  if (!id) return null
  return PRESET_IMAGES.find((p) => p.id === id)?.url ?? null
}

/** What address this image goes by in the config: built-in wallpapers keep an id reference, the rest keep their own url */
export function backgroundRefOf(item: BackgroundImageItem): string {
  return presetIdOf(item.url) ? item.url : item.isPreset ? presetRef(item.id) : item.url
}

/** Old configs stored the whole built-in SVG inline: match it by url so it can be swapped to an id reference */
function presetIdByUrl(url: string): string | null {
  if (!url.startsWith('data:')) return null
  return PRESET_IMAGES.find((p) => p.url === url)?.id ?? null
}

/**
 * Normalize a stored address into a "reference" shape.
 *
 * Two rewrites:
 * - the whole built-in SVG (old config) → `preset:<id>`, digesting that copy along the way;
 * - everything else stays as-is, **including data: URLs**: an old user-uploaded image is still
 *   just a base64 blob; reading/writing it (async) isn't this pure function's job. It's migrated
 *   into assets/ by reconcileBackgroundAssets at startup; until then, leaving it keeps the image visible.
 */
function normalizeImageRef(raw: string): string {
  const byPreset = presetIdByUrl(raw)
  return byPreset ? presetRef(byPreset) : raw
}

/** Built-in image groups (config shape: their addresses are already `preset:` references) */
export const PRESET_GROUPS: BackgroundGroup[] = [
  {
    id: 'group-ink-aesthetic',
    name: 'Paper & ink collection',
    images: [PRESET_IMAGES[0], PRESET_IMAGES[1], PRESET_IMAGES[2]].map((img) => ({
      ...img,
      url: presetRef(img.id),
    })),
    isPreset: true,
  },
  {
    id: 'group-nature-scenery',
    name: 'Mountains & sky',
    images: [PRESET_IMAGES[3], PRESET_IMAGES[4], PRESET_IMAGES[5]].map((img) => ({
      ...img,
      url: presetRef(img.id),
    })),
    isPreset: true,
  },
]

export const DEFAULT_CUSTOM_BACKGROUND: CustomBackgroundConfig = {
  enabled: false,
  mode: 'single',
  singleImageUrl: presetRef(PRESET_IMAGES[0].id),
  activeGroupId: PRESET_GROUPS[0].id,
  groups: [...PRESET_GROUPS],
  slideshowInterval: 60, // 1-minute slideshow by default
  slideshowOrder: 'sequence',
  fit: 'cover',
  blur: 0,
  uiOpacity: 70, // 70% opacity by default
}

export function normalizeCustomBackground(raw: unknown): CustomBackgroundConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_CUSTOM_BACKGROUND }
  }
  const r = raw as Record<string, unknown>

  const enabled = r.enabled === true
  const mode = r.mode === 'slideshow' ? 'slideshow' : 'single'
  const singleImageUrl =
    typeof r.singleImageUrl === 'string' && r.singleImageUrl.trim()
      ? normalizeImageRef(r.singleImageUrl.trim())
      : DEFAULT_CUSTOM_BACKGROUND.singleImageUrl
  const activeGroupId =
    typeof r.activeGroupId === 'string' && r.activeGroupId.trim()
      ? r.activeGroupId
      : DEFAULT_CUSTOM_BACKGROUND.activeGroupId

  let groups: BackgroundGroup[] = PRESET_GROUPS
  if (Array.isArray(r.groups) && r.groups.length > 0) {
    groups = r.groups.map((g, idx) => {
      const gObj = g as Record<string, unknown>
      const gId = typeof gObj.id === 'string' && gObj.id.trim() ? gObj.id : `group-${idx}`
      const gName = typeof gObj.name === 'string' && gObj.name.trim() ? gObj.name : t('Group {0}', idx + 1)
      const images: BackgroundImageItem[] = Array.isArray(gObj.images)
        ? gObj.images.map((img, iIdx) => {
            const iObj = img as Record<string, unknown>
            const url = typeof iObj.url === 'string' ? normalizeImageRef(iObj.url.trim()) : ''
            return {
              id: typeof iObj.id === 'string' && iObj.id.trim() ? iObj.id : `img-${idx}-${iIdx}`,
              name: typeof iObj.name === 'string' && iObj.name.trim() ? iObj.name : t('Image {0}', iIdx + 1),
              url,
              // Whether a wallpaper is built-in is decided by its address, not the stored flag:
              // when old config stored the whole SVG inline it may be empty, but once the address migrates to preset: it is built-in
              isPreset: presetIdOf(url) !== null,
            }
          }).filter((img) => Boolean(img.url))
        : []

      // Ensure every image ID in the group is unique
      const seenImg = new Set<string>()
      const uniqueImages = images.filter((img) => {
        if (!img.id || seenImg.has(img.id)) return false
        seenImg.add(img.id)
        return true
      })

      return {
        id: gId,
        name: gName,
        images: uniqueImages,
        isPreset: gObj.isPreset === true,
      }
    })
  }

  // Hard dedup: strict by ID, eliminating any duplicate key
  const seenGroupIds = new Set<string>()
  const uniqueGroups: BackgroundGroup[] = []
  for (const g of groups) {
    if (g.id && !seenGroupIds.has(g.id)) {
      seenGroupIds.add(g.id)
      uniqueGroups.push(g)
    }
  }

  // Backfill missing preset groups (only when truly absent, to avoid duplicates)
  for (const presetGroup of PRESET_GROUPS) {
    if (!seenGroupIds.has(presetGroup.id)) {
      seenGroupIds.add(presetGroup.id)
      uniqueGroups.push(presetGroup)
    }
  }

  groups = uniqueGroups.length > 0 ? uniqueGroups : [...PRESET_GROUPS]

  const validFits: BackgroundFit[] = ['cover', 'contain', 'center', 'repeat']
  const fit = validFits.includes(r.fit as BackgroundFit) ? (r.fit as BackgroundFit) : 'cover'

  const slideshowOrder: SlideshowOrder = r.slideshowOrder === 'random' ? 'random' : 'sequence'
  const slideshowInterval =
    typeof r.slideshowInterval === 'number' && r.slideshowInterval >= 5
      ? Math.round(r.slideshowInterval)
      : DEFAULT_CUSTOM_BACKGROUND.slideshowInterval

  const blur =
    typeof r.blur === 'number' && Number.isFinite(r.blur)
      ? Math.max(0, Math.min(30, Math.round(r.blur)))
      : DEFAULT_CUSTOM_BACKGROUND.blur

  const uiOpacity =
    typeof r.uiOpacity === 'number' && Number.isFinite(r.uiOpacity)
      ? Math.max(30, Math.min(95, Math.round(r.uiOpacity)))
      : DEFAULT_CUSTOM_BACKGROUND.uiOpacity

  return {
    enabled,
    mode,
    singleImageUrl,
    activeGroupId,
    groups,
    slideshowInterval,
    slideshowOrder,
    fit,
    blur,
    uiOpacity,
  }
}
