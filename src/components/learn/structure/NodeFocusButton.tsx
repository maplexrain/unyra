/**
 * 节点左上角的准星：拓扑变暗的唯一入口。
 *
 * 这是一个独立的 `<button>`，不参与卡片的拖拽手势——canvasPointer 在 pointerdown
 * 阶段看到 button 就直接让路，点击只做「选中这张卡 + 上下游聚焦」。
 */
import { memo } from 'react'
import { t } from '../../../i18n'

export const NodeFocusButton = memo(function NodeFocusButton({
  uuid,
  active,
  onFocusNode,
}: {
  uuid: string
  /** 当前卡是不是准星聚焦的根节点 */
  active: boolean
  onFocusNode: (uuid: string) => void
}) {
  return (
    <button
      type="button"
      data-node-focus={active ? 'true' : 'false'}
      aria-label={t('聚焦这张节点的上下游')}
      aria-pressed={active}
      title={t('聚焦上下游：只保留这张节点及其上游、下游；点空白退出')}
      className={`topo-node-focus ${active ? 'is-active' : ''}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation()
        onFocusNode(uuid)
      }}
    >
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
        <circle cx="8" cy="8" r="4.1" stroke="currentColor" strokeWidth="1.25" />
        <circle cx="8" cy="8" r="1.15" fill="currentColor" />
        <path
          d="M8 1.2v2.2M8 12.6v2.2M1.2 8h2.2M12.6 8h2.2"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </svg>
    </button>
  )
})
