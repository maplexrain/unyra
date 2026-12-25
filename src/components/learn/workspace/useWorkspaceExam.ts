/*
 * Exam bridge + node-claim watchdog for the main workspace.
 *
 * Both pieces are host-side wiring: the bridge persists exam events and dispatches the grading
 * workflow, while the watchdog wakes an agent that forgot to release a claim. Keeping them here
 * stops LearnWorkspace (already over the file-size ratchet) from growing every time the exam
 * lifecycle gains one more callback.
 */
import { useCallback } from 'react'
import type { ExamBridgeApi } from '../../../learn/useExamBridge'
import { useExamBridge } from '../../../learn/useExamBridge'
import { useNodeClaimWatch } from '../../../learn/useNodeClaimWatch'
import { examRecordOf } from '../../../learn/v4/examOps'
import { getParent } from '../../../learn/v4/selectors'
import type { LearnStore } from '../../../learn/types'
import type { TabRef } from '../../../learn/types/tabs'
import type { useAgent } from '../../../learn/useAgent'
import { t } from '../../../i18n'

type AgentApi = ReturnType<typeof useAgent>

export function useWorkspaceExam(opts: {
  getLatest: () => LearnStore
  set: (next: LearnStore) => void
  openTab: (ref: TabRef) => void
  agent: AgentApi
  hasKey: boolean
  providerName: string
  onToast: (msg: string) => void
  onOpenSettings: () => void
}): ExamBridgeApi {
  const { getLatest, set, openTab, agent, hasKey, providerName, onToast, onOpenSettings } = opts

  const onSubmitted = useCallback(
    (examId: string, attemptId: string) => {
      if (!hasKey) {
        onToast(t('Exam submitted. Grading and mistake explanations need AI — fill in the API key for "{0}" in Settings first.', providerName))
        onOpenSettings()
        return
      }
      const st = getLatest()
      const ex = examRecordOf(st, examId)
      const host = ex ? getParent(st, ex.id) : undefined
      agent.runWorkflow('exam-grade', {
        nodeId: host?.id,
        params: { target: host?.id ?? '', examId, attemptId },
      })
    },
    [agent, getLatest, hasKey, onOpenSettings, onToast, providerName],
  )

  /** Open-book exam: put the host teaching document in front so the material is readable immediately. */
  const onOpenMaterial = useCallback(
    (examId: string) => {
      const st = getLatest()
      const ex = examRecordOf(st, examId)
      const host = ex ? getParent(st, ex.id) : undefined
      if (host?.kind === 'doc') openTab({ kind: 'teach', nodeId: host.id })
    },
    [getLatest, openTab],
  )

  const exam = useExamBridge({ getLatest, set, onSubmitted, onOpenMaterial })
  useNodeClaimWatch({ getLatest, set, agent, enabled: true })
  return exam
}