/**
 * This file resolves a set of background image URLs into directly usable srcs (see the note
 * in user/background).
 *
 * Why a hook instead of writing it per component: `asset:` reads from disk, `preset:`
 * looks up a constant, external links pass through as-is — the three shapes converge in
 * resolveBackgroundSrc, and 'do not show until loaded' is something both components need
 * (GlobalBackground fills the screen, AppearancePanel draws the thumbnail).
 *
 * Two deliberate choices:
 * - The dependency is one joined string, not an array: an array gets a new identity every
 *   render; putting it in the dependency directly would rerun this effect every frame
 *   (reading the disk like crazy);
 * - The result is stored together with 'which URL set it was computed from' (same scheme
 *   as UserAvatar): this makes 'on image change, do not show the stale one' a pure check,
 *   no need to clear once via a synchronous setState in the effect.
 */
import { useEffect, useState } from 'react'
import { resolveBackgroundSrc } from '../../user/background'

/** The separator is a control character that does not appear in a normal URL, so two URLs are not glued into one */
const SEP = '\u0001'

const EMPTY: Record<string, string> = {}

/**
 * Take a set of URLs and return a 'URL → directly usable src' map.
 * Ones that cannot be resolved (file deleted, invalid URL) are absent from the result — the
 * caller skips that entry accordingly.
 */
export function useBackgroundSrcs(urls: string[]): Record<string, string> {
  const key = urls.filter(Boolean).join(SEP)
  const [resolved, setResolved] = useState<{ key: string; map: Record<string, string> }>({
    key: '',
    map: EMPTY,
  })

  useEffect(() => {
    const list = key ? key.split(SEP) : []
    if (!list.length) return
    let alive = true
    void Promise.all(
      list.map(async (url) => [url, await resolveBackgroundSrc(url)] as const),
    ).then((pairs) => {
      if (!alive) return
      const map: Record<string, string> = {}
      for (const [url, src] of pairs) if (src) map[url] = src
      setResolved({ key, map })
    })
    return () => {
      alive = false
    }
  }, [key])

  // Only keep the value computed from the current URL set; while not loaded yet, treat as 'none yet'.
  return resolved.key === key ? resolved.map : EMPTY
}

/** Use when only one URL is needed (one fewer array wrapper) */
export function useBackgroundSrc(url: string): string | null {
  const map = useBackgroundSrcs([url])
  return url ? (map[url] ?? null) : null
}
