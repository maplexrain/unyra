import { t } from '../../i18n'

/**
 * Font-size ratio hint at the bottom-right of the document (flashes when zooming with
 * Ctrl + wheel).
 *
 * Shared by node docs (NodeNote) and local file preview (LocalDoc, including .tex): both zoom
 * the same appearance setting, so the readout should look identical. It stays mounted and
 * only switches opacity — smooth in and out, and one less exit transition to manage.
 */
export function DocZoomHud({ visible, pct }: { visible: boolean; pct: number }) {
  return (
    <div
      aria-hidden={!visible}
      className={`no-print pointer-events-none absolute bottom-11 right-4 flex items-baseline gap-1.5 rounded-lg border border-line-strong bg-card/95 px-3 py-1.5 shadow-[0_6px_20px_rgba(31,27,23,0.12)] transition-opacity duration-300 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <span className="text-[10.5px] text-ink-faint">{t('Font size')}</span>
      <span className="text-[13px] font-medium tabular-nums text-ink-strong">{pct}%</span>
    </div>
  )
}
