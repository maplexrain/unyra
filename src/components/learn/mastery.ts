import type { MasteryStatus } from '../../learn/types'
import { MASTERY_LABEL } from '../../learn/types'

export const STATUS_ORDER: MasteryStatus[] = ['learning', 'mastered']

/** Colors for mastery status: node branch marker (StatusBranch) and selected state (state changes by the Agent; the view layer is read-only) */
export const STATUS_META: Record<MasteryStatus, { label: string; mark: string }> = {
  learning: { label: MASTERY_LABEL.learning, mark: 'text-warn' },
  mastered: { label: MASTERY_LABEL.mastered, mark: 'text-ok' },
}
