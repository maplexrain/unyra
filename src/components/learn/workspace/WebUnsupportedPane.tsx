import { ExternalLink, Globe } from 'lucide-react'
import { t } from '../../../i18n'
import { openExternalLink } from '../../../lib/externalLink'

/**
 * Placeholder for web tabs in WebUI mode: the built-in browser is unavailable, so it guides the
 * user to open in the current browser.
 * Split out of GroupBody to keep the body render function from growing further.
 */
export function WebUnsupportedPane({ url }: { url: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-card p-6 text-center select-none">
      <Globe size={32} className="text-seal/70" />
      <div className="text-[14px] font-semibold text-ink-strong">{t('WebUI 模式不支持内置浏览器')}</div>
      <p className="max-w-md text-[12px] text-ink-faint">
        {url ? t('该网页可在当前浏览器新标签页中打开访问。') : t('WebUI 模式下请直接在当前浏览器中浏览网页。')}
      </p>
      {url && (
        <button
          type="button"
          onClick={() => void openExternalLink(url)}
          className="flex items-center gap-1.5 rounded-lg bg-seal px-3 py-1.5 text-[12px] font-medium text-white transition hover:bg-seal-deep cursor-pointer"
        >
          <ExternalLink size={13} />
          {t('在当前浏览器打开')}
        </button>
      )}
    </div>
  )
}
