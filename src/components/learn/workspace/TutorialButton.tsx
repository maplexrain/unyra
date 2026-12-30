import { BookOpen } from 'lucide-react'
import { openWebLink } from '../../../lib/externalLink'
import { t } from '../../../i18n'

/** Official Unyra tutorial site (unyra-site, published on GitHub Pages). */
export const TUTORIAL_URL = 'https://maplexrain.github.io/docs/'

/**
 * Top-bar tutorial entry: opens the tutorial site in an in-app web tab.
 *
 * openWebLink delegates to the handler registered by LearnWorkspace (openWebTab), so an already
 * open tutorial tab is activated instead of duplicated; WebUI has no built-in browser and falls
 * back to the system browser.
 */
export default function TutorialButton() {
  return (
    <button
      type="button"
      title={t('Tutorial')}
      aria-label={t('Tutorial')}
      onClick={() => openWebLink(TUTORIAL_URL)}
      className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border-0 bg-transparent px-2.5 text-ink-soft transition-all duration-150 hover:bg-line/60 hover:text-ink"
    >
      <span><BookOpen size={14} /></span>
      <span className="topbar-toggle-label text-[11px]">{t('Tutorial')}</span>
    </button>
  )
}