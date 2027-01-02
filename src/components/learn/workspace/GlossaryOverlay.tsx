import type { LearnStore } from '../../../learn/types'
import type { GroupBodyCtx } from './GroupBodyCtx'
import FloatingWindowOverlay from './FloatingWindowOverlay'
import { GroupKnowledgeTab } from './GroupKnowledgeTab'

export interface GlossaryOverlayProps {
  goalId: string
  open?: boolean
  closing?: boolean
  onClose: () => void
  store: LearnStore
  getLatest: GroupBodyCtx['getLatest']
  set: GroupBodyCtx['set']
  openTab: GroupBodyCtx['openTab']
  onToast: GroupBodyCtx['onToast']
  canvasChannel: GroupBodyCtx['canvasChannel']
}

/** The definition reader (formerly the fixed Glossary page) opened as a topology-style window. */
export default function GlossaryOverlay({
  goalId,
  open = true,
  closing = false,
  onClose,
  store,
  getLatest,
  set,
  openTab,
  onToast,
  canvasChannel,
}: GlossaryOverlayProps) {
  return (
    <FloatingWindowOverlay open={open} closing={closing} onClose={onClose} kind="glossary">
      <GroupKnowledgeTab
        store={store}
        goalId={goalId}
        getLatest={getLatest}
        set={set}
        openTab={openTab}
        onToast={onToast}
        canvasChannel={canvasChannel}
        onAfterOpenSource={onClose}
      />
    </FloatingWindowOverlay>
  )
}
