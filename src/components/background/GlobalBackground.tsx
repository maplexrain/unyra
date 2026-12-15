/**
 * Global image background and slideshow playback component.
 *
 * Mounted at the bottom layer of the app viewport (z-0 / fixed inset-0); UI panels lower
 * their opacity to show the background through. Supports single wallpaper, image-group
 * slideshow (order / shuffle), smooth cross-fade tween transitions, scale fill strategy
 * (cover/contain/center/repeat), Gaussian blur and darkening mask.
 *
 * The config stores **URLs** (`preset:` / `asset:` / external link), not the image
 * itself (see the file header of lib/customBackground). So the whole group's URLs are
 * resolved into usable srcs before drawing — **the group resolves together**, not per
 * image when its turn comes: the slideshow switches image every few tens of seconds;
 * reading disk only then would show a white flash once, while a group is only three to
 * five images.
 */

import { useEffect, useRef, useState } from 'react'
import { DEFAULT_CUSTOM_BACKGROUND, type CustomBackgroundConfig } from '../../lib/customBackground'
import { useBackgroundSrcs } from './useBackgroundSrc'

interface Props {
  customBg?: CustomBackgroundConfig
  isDark?: boolean
}

export default function GlobalBackground({ customBg }: Props) {
  const isEnabled = Boolean(customBg?.enabled)
  const cfg = customBg ?? DEFAULT_CUSTOM_BACKGROUND

  const {
    mode,
    singleImageUrl,
    activeGroupId,
    groups,
    slideshowInterval,
    slideshowOrder,
    fit = 'cover',
    blur = 0,
  } = cfg

  // Extract the image list from the current group
  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? groups[0]
  const groupImages = activeGroup?.images ?? []

  /*
   * Resolve this group's URLs into drawable srcs (see useBackgroundSrcs: it caches results
   * per URL group). Single-image mode still resolves the group's URLs together — the user
   * may switch to slideshow anytime, and resolving a few more files buys a switch with no
   * wait.
   */
  const srcMap = useBackgroundSrcs([
    singleImageUrl,
    ...groupImages.map((img) => img.url),
  ])
  /** URL → drawable src; ones that cannot be resolved (file gone) are treated as absent */
  const srcOf = (url: string): string => (url ? (srcMap[url] ?? '') : '')

  // Currently playing image index
  const [currentIndex, setCurrentIndex] = useState(0)

  // Decide the current main display image URL (empty string when not resolved yet; neither layer draws, leaving an empty base)
  let targetUrl = srcOf(singleImageUrl)
  if (mode === 'slideshow' && groupImages.length > 0) {
    const safeIdx = currentIndex % groupImages.length
    targetUrl = srcOf(groupImages[safeIdx]?.url ?? '') || targetUrl
  }

  // Double-layer cross-fade state management: layer A and layer B
  const [layers, setLayers] = useState<{
    front: 'a' | 'b'
    urlA: string
    urlB: string
  }>({
    front: 'a',
    urlA: targetUrl,
    urlB: targetUrl,
  })

  // Smooth layer-switch transition when the target URL changes
  useEffect(() => {
    if (!isEnabled) return
    setLayers((prev) => {
      if (prev.front === 'a') {
        if (prev.urlA === targetUrl) return prev
        return { front: 'b', urlA: prev.urlA, urlB: targetUrl }
      } else {
        if (prev.urlB === targetUrl) return prev
        return { front: 'a', urlA: targetUrl, urlB: prev.urlB }
      }
    })
  }, [isEnabled, targetUrl])

  // Driven by the slideshow timer
  const timerRef = useRef<number | null>(null)
  useEffect(() => {
    if (!isEnabled || mode !== 'slideshow' || groupImages.length <= 1) {
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
      return
    }

    const intervalMs = Math.max(5000, (slideshowInterval || 60) * 1000)

    timerRef.current = window.setInterval(() => {
      setCurrentIndex((prev) => {
        if (slideshowOrder === 'random' && groupImages.length > 1) {
          let next = Math.floor(Math.random() * groupImages.length)
          while (next === prev % groupImages.length) {
            next = Math.floor(Math.random() * groupImages.length)
          }
          return next
        }
        return (prev + 1) % groupImages.length
      })
    }, intervalMs)

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
    }
  }, [isEnabled, mode, slideshowInterval, slideshowOrder, groupImages.length])

  if (!isEnabled) return null

  // Background style computation (by fit strategy)
  const getBackgroundStyle = (url: string, isVisible: boolean) => {
    const bgStyle: React.CSSProperties = {
      backgroundImage: url ? `url("${url}")` : undefined,
      opacity: isVisible ? 1 : 0,
      transition: 'opacity 1200ms cubic-bezier(0.4, 0, 0.2, 1)',
      filter: blur > 0 ? `blur(${blur}px)` : undefined,
      // Blur edge extension to eliminate fullscreen filter white edges
      transform: blur > 0 ? 'scale(1.05)' : 'none',
    }

    if (fit === 'cover') {
      bgStyle.backgroundSize = 'cover'
      bgStyle.backgroundPosition = 'center center'
      bgStyle.backgroundRepeat = 'no-repeat'
    } else if (fit === 'contain') {
      bgStyle.backgroundSize = 'contain'
      bgStyle.backgroundPosition = 'center center'
      bgStyle.backgroundRepeat = 'no-repeat'
    } else if (fit === 'repeat') {
      bgStyle.backgroundSize = 'auto'
      bgStyle.backgroundPosition = 'top left'
      bgStyle.backgroundRepeat = 'repeat'
    } else {
      // center: centered at original size
      bgStyle.backgroundSize = 'auto'
      bgStyle.backgroundPosition = 'center center'
      bgStyle.backgroundRepeat = 'no-repeat'
    }

    return bgStyle
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Layer A */}
      <div
        className="absolute inset-0 h-full w-full will-change-[opacity]"
        style={getBackgroundStyle(layers.urlA, layers.front === 'a')}
      />

      {/* Layer B (used for cross-fading) */}
      <div
        className="absolute inset-0 h-full w-full will-change-[opacity]"
        style={getBackgroundStyle(layers.urlB, layers.front === 'b')}
      />
    </div>
  )
}
