import { t } from '../../i18n'

/**
 * 文档右下角的字号比例提示（Ctrl + 滚轮缩放时亮一下）。
 *
 * 节点文档（NodeNote）与本地文件预览（LocalDoc，含 .tex）共用这一份：
 * 两处缩放的是同一个外观设置，读数样式也该一模一样。
 * 常挂不卸载、只切透明度，进出都平滑，也省掉一套退场时序。
 */
export function DocZoomHud({ visible, pct }: { visible: boolean; pct: number }) {
  return (
    <div
      aria-hidden={!visible}
      className={`no-print pointer-events-none absolute bottom-11 right-4 flex items-baseline gap-1.5 rounded-lg border border-line-strong bg-card/95 px-3 py-1.5 shadow-[0_6px_20px_rgba(31,27,23,0.12)] transition-opacity duration-300 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <span className="text-[10.5px] text-ink-faint">{t('字号')}</span>
      <span className="text-[13px] font-medium tabular-nums text-ink-strong">{pct}%</span>
    </div>
  )
}
