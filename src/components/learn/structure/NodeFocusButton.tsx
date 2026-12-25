/**
 * Crosshair at the node's top-left: the only entry that dims the topology.
 *
 * It is a standalone `<button>` and does not take part in card drag gestures — canvasPointer
 * yields to it at pointerdown; a click only selects this card and focuses its upstream /
 * downstream closure.
 */
import { memo } from 'react'
import { t } from '../../../i18n'

export const NodeFocusButton = memo(function NodeFocusButton({
  uuid,
  active,
  onFocusNode,
}: {
  uuid: string
  /** Whether this card is the root node of the crosshair focus */
  active: boolean
  onFocusNode: (uuid: string) => void
}) {
  return (
    <button
      type="button"
      data-node-focus={active ? 'true' : 'false'}
      aria-label={t('Focus upstream and downstream of this node')}
      aria-pressed={active}
      title={t('Focus flow: keep only this node with its upstream and downstream; click empty space to exit')}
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
