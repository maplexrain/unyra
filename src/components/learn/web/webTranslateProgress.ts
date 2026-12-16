/** Live whole-page translation progress shown in the renderer (saved per tab; the toolbar button and address bar share one rule). */
import type { TranslationEngine } from '../../../learn/web/translator'

export type PageTranslatePhase = 'extracting' | 'translating' | 'done' | 'error'

export interface PageTranslateProgress {
  tabId: string
  engine: TranslationEngine
  phase: PageTranslatePhase
  /** Segments processed so far (the AI engine calls back once per chunk, so it jumps up). */
  done: number
  /** Segments to translate this run; still 0 during extraction. */
  total: number
  error?: string
}

/** All context needed by the translate button in the left 40px toolbar. */
export interface WebTranslateRail {
  progress: PageTranslateProgress | null
  /** The page is actively listening for new content (incremental translation). */
  isObserving: boolean
  /** Auto-translate the whole page when the web page opens (default on; affects only the auto trigger, not manual). */
  autoEnabled?: boolean
  onToggleAuto?: () => void
  onTranslate: (engine: TranslationEngine) => void
  onClear: () => void
}
