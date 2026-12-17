/**
 * Shared helpers for appearance setting modules: patch the live Appearance store and reuse the
 * real settings-page panel as the module form.
 */
import {
  DEFAULT_APPEARANCE,
  getAppearance,
  setAppearance,
  type Appearance,
} from '../../lib/appearance'
import { DEFAULT_CUSTOM_BACKGROUND, type CustomBackgroundConfig } from '../../lib/customBackground'

export function patchAppearance(patch: Partial<Appearance>): void {
  setAppearance({ ...getAppearance(), ...patch })
}

export function patchCustomBg(patch: Partial<CustomBackgroundConfig>): void {
  const cur = getAppearance()
  setAppearance({ ...cur, customBg: { ...(cur.customBg ?? DEFAULT_CUSTOM_BACKGROUND), ...patch } })
}

/** Toast sink for forms embedded in a setting bubble (the settings page supplies its own toast) */
export const noopToast = (_msg: string): void => {}

/** Appearance with every scalar field guaranteed (the raw type marks them optional) */
export function fullAppearance(a: Appearance = getAppearance()): Appearance & {
  cardStackDepth: number
  cardStackMotion: NonNullable<Appearance['cardStackMotion']>
  cardStackFeel: NonNullable<Appearance['cardStackFeel']>
  uiFontScale: number
} {
  return { ...DEFAULT_APPEARANCE, ...a } as Appearance & {
    cardStackDepth: number
    cardStackMotion: NonNullable<Appearance['cardStackMotion']>
    cardStackFeel: NonNullable<Appearance['cardStackFeel']>
    uiFontScale: number
  }
}