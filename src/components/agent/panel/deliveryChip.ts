/**
 * Mapping from a delivery ledger entry to what the content browser opens.
 *
 * A delivery reference is a real path — absolute, or a path alias:
 * - `@files/…` / `@goal/…`: a real file under the goal directory;
 * - `@docs/<nodeId>`: the teaching-document node record (content browser opens it as its node kind);
 * - an absolute path outside the goal: a plain local file.
 *
 * There is deliberately no type-guessing here (no uuid / title-path / suffix heuristics): the
 * delivery layer only resolves the path, and the content browser decides which viewer opens it.
 */
import type { DeliveryFile } from '../../../agent/delivery'
import type { ChipPayload } from '../../../lib/chipSyntax'
import type { LearnStore } from '../../../learn/types'
import { t } from '../../../i18n'
import { userAbsPath } from '../../../lib/storage'
import { decodeNodeFileId } from '../../../learn/v4/paths'
import { canonicalAliasPath, isAbsolutePath, parseAlias, resolveFileUrlRef } from '../../../learn/pathAliases'
import { liveLearnStore } from '../../../learn/store/live'
import { nodeFromRecordPath } from '../../../learn/nodeTab'

export interface DeliveryTarget {
  /** Local payload handed to the content browser; null when the path is unusable */
  payload: ChipPayload | null
  problem: string | null
  /** Absolute disk path for the pre-render existence check */
  absPath: string | null
  /** Human-readable node title resolved from the node record path, when available */
  title: string | null
}

function normPath(path: string): string {
  return path.replace(/\\/g, '/').trim().replace(/^\.\/+/, '').replace(/\/+$/, '')
}

function nodeGoalOf(store: LearnStore | null, nodeId: string): string | undefined {
  if (!store) return undefined
  const direct = store.nodes[nodeId]
  if (direct?.goalId) return direct.goalId
  return Object.values(store.nodes).find((n) => decodeNodeFileId(n.id) === nodeId)?.goalId
}

function invalidPathProblem(): string {
  return t('Delivery paths must be an absolute path or a @files/… / @docs/… / @goal/… alias')
}

export function deliveryTargetOf(file: DeliveryFile, fallbackGoalId?: string): DeliveryTarget {
  const raw = normPath(file.path ?? '')
  if (!raw) {
    return { payload: null, problem: invalidPathProblem(), absPath: null, title: null }
  }
  if (raw.startsWith('file://') || raw.split('/').some((seg) => seg === '..')) {
    return { payload: null, problem: invalidPathProblem(), absPath: null, title: null }
  }

  let absPath: string
  let goalId = file.goalId || fallbackGoalId

  if (isAbsolutePath(raw)) {
    absPath = raw
  } else if (raw.startsWith('@')) {
    if (/^@(?:workspace|workspaces)(?:\/|$)/i.test(raw)) {
      return { payload: null, problem: invalidPathProblem(), absPath: null, title: null }
    }
    const parsed = parseAlias(raw)
    if (!parsed || !parsed.rest) {
      return { payload: null, problem: invalidPathProblem(), absPath: null, title: null }
    }
    const store = liveLearnStore()
    if (!goalId) goalId = store?.activeGoalId ?? undefined
    if (parsed.alias === 'docs') {
      const nodeId = decodeNodeFileId(parsed.rest.replace(/\.json$/i, ''))
      const nodeGoal = nodeGoalOf(store, nodeId)
      if (nodeGoal) goalId = nodeGoal
    }
    if (!goalId) {
      return { payload: null, problem: t('Missing goal context; cannot resolve this path alias'), absPath: null, title: null }
    }
    const ref = resolveFileUrlRef(canonicalAliasPath(raw), { goalId })
    if (!ref) {
      return { payload: null, problem: invalidPathProblem(), absPath: null, title: null }
    }
    absPath = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path) ?? ref.path
  } else {
    // Title paths, bare uuids, and other non-path references are no longer delivery paths.
    return { payload: null, problem: invalidPathProblem(), absPath: null, title: null }
  }

  const store = liveLearnStore()
  const nodeTitle = (store ? nodeFromRecordPath(store, raw)?.title.trim() : '') || ''
  const title = (file.title ?? '').trim() || nodeTitle
  const payload: ChipPayload = {
    type: 'local',
    path: absPath,
    ...(title || file.note?.trim() ? { title: title || file.note?.trim() } : {}),
    ...(goalId ? { goalId } : {}),
  }
  return { payload, problem: null, absPath, title: title || null }
}

export function deliveryTargetsOf(file: DeliveryFile, fallbackGoalId?: string): DeliveryTarget[] {
  return [deliveryTargetOf(file, fallbackGoalId)]
}