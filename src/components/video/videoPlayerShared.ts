/*
 * This file owns VideoPlayer's **constants and local-storage reads** — playback-speed preset
 * tiers, center playback bubble duration, and the localStorage keys and fault-tolerant reads
 * for volume / mute / speed / subtitle font size.
 * Moved over unchanged from the constants block in VideoPlayer.tsx (comments came with it),
 * shared by the facade and the sub-modules.
 */

export const SPEED_PRESETS = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0]
/** Full duration of the center play/pause bubble (aligned with moji-center-pop in motion.css: fade-in + hold + fade-out) */
export const CENTER_FEEDBACK_MS = 700
export const VOLUME_STORAGE_KEY = 'moji.video.volume'
export const MUTED_STORAGE_KEY = 'moji.video.muted'
export const PLAYBACK_RATE_STORAGE_KEY = 'moji.video.playbackRate'

export const readStoredVolume = (): number => {
  try {
    const v = localStorage.getItem(VOLUME_STORAGE_KEY)
    if (v !== null) {
      const num = parseFloat(v)
      if (Number.isFinite(num) && num >= 0 && num <= 1) return num
    }
  } catch {
    // Ignore the error
  }
  return 1
}

export const readStoredMuted = (): boolean => {
  try {
    return localStorage.getItem(MUTED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export const readStoredRate = (): number => {
  try {
    const r = localStorage.getItem(PLAYBACK_RATE_STORAGE_KEY)
    if (r !== null) {
      const num = parseFloat(r)
      if (Number.isFinite(num) && num >= 0.25 && num <= 3.0) return num
    }
  } catch {
    // Ignore the error
  }
  return 1.0
}

export const SUBTITLE_SCALE_STORAGE_KEY = 'moji.video.subtitleScale'
export const readStoredSubtitleScale = (): number => {
  try {
    const s = localStorage.getItem(SUBTITLE_SCALE_STORAGE_KEY)
    if (s !== null) {
      const num = parseFloat(s)
      if (Number.isFinite(num) && num >= 0.5 && num <= 2.5) return num
    }
  } catch {
    // Ignore the error
  }
  return 0.8
}
