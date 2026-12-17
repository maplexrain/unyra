/**
 * The classroom tab keepalive resident layer: every classroom tab open in this cell stays
 * mounted while switching tabs only toggles visibility, preserving playlist position,
 * playback state, subtitle settings and viewport camera.
 */
import type { LearnStore, LearnTab, TabRef } from '../../../learn/types'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import type { GroupBodyCtx } from './GroupBodyCtx'
import { ClassroomTabView } from './MediaFileViews'

export type ClassroomTab = LearnTab & { ref: Extract<TabRef, { kind: 'classroom' }> }

export interface ClassroomTabLayerProps {
  tabs: ClassroomTab[]
  activeId: string | null
  store: LearnStore
  setTabView: GroupBodyCtx['setTabView']
  onToast?: (message: string) => void
}

export default function ClassroomTabLayer({
  tabs,
  activeId,
  store,
  setTabView,
  onToast,
}: ClassroomTabLayerProps) {
  return (
    <>
      {tabs.map((tab) => {
        const active = tab.id === activeId
        const fn = getNodeOfKind(store, tab.ref.nodeId, 'file')
        const abs = fn?.data.fileKind === 'local' ? localPathOfFileNode(store, fn) : null
        return (
          <div
            key={tab.id}
            data-classroom-tab-layer={active ? 'active' : 'hidden'}
            aria-hidden={!active}
            className={
              active
                ? 'absolute inset-0 z-10 flex min-h-0 flex-col bg-card'
                : 'absolute inset-0 -z-10 hidden'
            }
          >
            <ClassroomTabView
              store={store}
              nodeId={tab.ref.nodeId}
              active={active}
              onToast={onToast}
              onOpenSource={fn && abs ? () => setTabView(tab.id, 'source') : undefined}
            />
          </div>
        )
      })}
    </>
  )
}