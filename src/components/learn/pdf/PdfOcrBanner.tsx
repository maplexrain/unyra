/**
 * The 'OCR not connected' banner at the top of the PDF (display only).
 *
 * Show/hide logic belongs to the parent (PdfDocView): when a scanned document cannot
 * produce a text layer, onRequireOcr resets dismissed (bringing the banner back), so the
 * dismissed state stays in the parent — this component only handles appearance and
 * navigation. 'Connect OCR' opens 'Settings → Models → Capabilities' directly via
 * moji:open-caps (see SettingsPanel).
 */

import { Sparkles, X } from 'lucide-react'
import { t } from '../../../i18n'

interface Props {
  /** OCR is connected (mode !== 'off' in the capability config and parameters are complete) */
  enabled: boolean
  dismissed: boolean
  onDismiss: () => void
}

export function PdfOcrBanner({ enabled, dismissed, onDismiss }: Props) {
  if (enabled || dismissed) return null

  return (
    <div className="no-print flex items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-[12px] text-ink-strong select-none">
      <div className="flex items-center gap-2 min-w-0">
        <Sparkles size={14} className="text-amber-500 shrink-0" />
        <span className="truncate">
          {t('OCR is not set up, so text on scanned pages cannot be selected or copied yet. Enable it under Settings → Model → Capabilities (DeepSeek or a local service).')}
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0 ml-3">
        <button
          type="button"
          onClick={handleOpenOcrConfig}
          className="rounded-none bg-seal px-2.5 py-1 text-[11px] font-medium text-white hover:bg-seal-deep transition"
        >
          {t('Set up OCR')}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          title={t('Dismiss')}
          className="p-1 text-ink-soft hover:text-ink transition"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  )
}

/** Open settings and jump straight to 'Model → Capability access' (SettingsPanel listens for moji:open-caps) */
function handleOpenOcrConfig(): void {
  try {
    localStorage.setItem('moji:settings:tab', 'ai')
  } catch {}
  window.dispatchEvent(new CustomEvent('moji:open-caps', { detail: 'ocr' }))
  window.dispatchEvent(new CustomEvent('moji:open-tab', { detail: { kind: 'settings' } }))
}
