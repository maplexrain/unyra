/**
 * Target directory and pinyin search provider for the Vim :open / :o command:
 * supports searching teaching docs, notes, exam records, super-documents, videos, files, project
 * files, settings tab, usage tab and exam window under the current target by pinyin initials, full
 * pinyin, or Chinese text.
 */

import PinyinModule from 'pinyin-match'
import type { LearnStore, TabRef } from '../learn/types'
import { nodeById, nodesOf, superDocsOf } from '../learn/v4/view'
import { getNodesByKind, getParent } from '../learn/v4/selectors'
import { toExam } from '../learn/v4/examOps'
import { t } from '../i18n'

const PinyinMatch: { match: (input: string, keys: string) => [number, number] | false } =
  (PinyinModule as any)?.default || PinyinModule

export type VimOpenKind =
  | 'teaching'
  | 'note'
  | 'examRecord'
  | 'superdoc'
  | 'video'
  | 'file'
  | 'settings'
  | 'user'
  | 'terminal'
  | 'usage'
  | 'examWindow'

export interface VimOpenTarget {
  id: string
  title: string
  subtitle?: string
  badge: string
  kind: VimOpenKind
  action: () => void
}

export interface BuildOpenTargetsParams {
  store: LearnStore
  openTab: (ref: TabRef) => void
  openExam: (examId: string) => void
  openExamCopy: (nodeId: string, examId: string, attemptId: string) => void
  newExam: (nodeId: string) => void
  openLocalFile?: (path: string) => void
  /** Open regular settings; omitted falls back to opening only the settings tab (keeps legacy callers) */
  openSettings?: () => void
}

/** Build the list of all openable targets under the current target from LearnStore */
export function buildOpenTargets(params: BuildOpenTargetsParams): VimOpenTarget[] {
  const { store, openTab, openExam, openExamCopy, newExam, openLocalFile, openSettings } = params
  const targets: VimOpenTarget[] = []
  const activeGoalId = store.activeGoalId
  const goalNodes = nodesOf(store).filter((n) => !activeGoalId || n.goalId === activeGoalId)

  // 1. Teaching docs
  for (const node of goalNodes) {
    targets.push({
      id: `teach:${node.id}`,
      title: node.title,
      subtitle: t('Study document · {0}', node.title),
      badge: t('Study document'),
      kind: 'teaching',
      action: () => openTab({ kind: 'teach', nodeId: node.id }),
    })
  }

  // 2. Note nodes deleted: old notes migrated to file nodes, opened via the file targets below.

  // 4. Exam records (Exam attempts)
  const goalExams = getNodesByKind(store, 'exam')
    .filter((ex) => !activeGoalId || ex.goalId === activeGoalId)
    .map((ex) => toExam(store, ex))
  for (const ex of goalExams) {
    const parentNode = nodeById(store, ex.nodeId)
    const nodeTitle = parentNode?.title || ''
    for (const att of ex.attempts || []) {
      const when = new Date(att.startedAt)
      const dateStr = `${when.getMonth() + 1}/${when.getDate()}`
      targets.push({
        id: `exam-record:${att.id}`,
        title: `${ex.title} attempt (${dateStr})`.trim(),
        subtitle: t('Exam record · {0}', nodeTitle),
        badge: t('Exam record'),
        kind: 'examRecord',
        action: () => openExamCopy(ex.nodeId, ex.id, att.id),
      })
    }
  }

  // 5. Super-documents
  for (const node of goalNodes) {
    for (const sd of superDocsOf(node)) {
      targets.push({
        id: `super:${node.id}:${sd.name}`,
        title: sd.name,
        subtitle: t('Super document · {0}', node.title),
        badge: t('Super document'),
        kind: 'superdoc',
        action: () => openTab({ kind: 'super', nodeId: sd.id }),
      })
    }
  }
  for (const rec of getNodesByKind(store, 'superdoc')) {
    if (getParent(store, rec.id) || (activeGoalId && rec.goalId !== activeGoalId)) continue
    targets.push({
      id: `super:detached:${rec.title}`,
      title: rec.title,
      subtitle: t('Detached super document'),
      badge: t('Super document'),
      kind: 'superdoc',
      action: () => openTab({ kind: 'super', nodeId: rec.id }),
    })
  }

  // 6. Videos
  const vList = getNodesByKind(store, 'video').filter((vn) => !activeGoalId || vn.goalId === activeGoalId)
  for (const vn of vList) {
    targets.push({
      id: `video:${vn.id}`,
      title: vn.title || t('Video study'),
      subtitle: t('Video study'),
      badge: t('Video'),
      kind: 'video',
      action: () => openTab({ kind: 'video', videoId: vn.id, goalId: activeGoalId ?? undefined }),
    })
  }
  targets.push({
    id: `video:new`,
    title: t('New video study'),
    subtitle: t('Open a video study tab'),
    badge: t('Video'),
    kind: 'video',
    action: () => openTab({ kind: 'video' }),
  })

  // 7. Files (file nodes / local files)
  const goalFileNodes = getNodesByKind(store, 'file').filter((fn) => !activeGoalId || fn.goalId === activeGoalId)
  for (const fn of goalFileNodes) {
    targets.push({
      id: `filenode:${fn.id}`,
      title: fn.title,
      subtitle: t('File · {0}', fn.data.url),
      badge: t('File'),
      kind: 'file',
      action: () => openTab({ kind: 'local', path: fn.data.url, title: fn.title }),
    })
  }
  for (const lf of store.localFiles || []) {
    if (!targets.some((t) => t.id === `file:${lf.path}`)) {
      targets.push({
        id: `file:${lf.path}`,
        title: lf.name,
        subtitle: t('Local file · {0}', lf.path),
        badge: t('File'),
        kind: 'file',
        action: () => (openLocalFile ? openLocalFile(lf.path) : openTab({ kind: 'local', path: lf.path, title: lf.name })),
      })
    }
  }

  // 8. Settings tab
  targets.push({
    id: 'settings',
    title: t('System settings'),
    subtitle: t('Appearance, shortcuts, and model settings'),
    badge: t('Settings tab'),
    kind: 'settings',
    action: () => (openSettings ? openSettings() : openTab({ kind: 'settings' })),
  })

  // 9.5 User center tab
  targets.push({
    id: 'user',
    title: t('User Center'),
    subtitle: t('Switch between users, edit profile, and personal preferences'),
    badge: t('User tab'),
    kind: 'user',
    action: () => openTab({ kind: 'user' }),
  })

  // 9.8 Terminal console tab
  targets.push({
    id: 'terminal',
    title: t('Terminal console'),
    subtitle: t('Command console and controlled process runner'),
    badge: t('Terminal tab'),
    kind: 'terminal',
    action: () => openTab({ kind: 'terminal' }),
  })

  // 10. Usage tab
  targets.push({
    id: 'usage',
    title: t('Model usage statistics'),
    subtitle: t('Token usage and call statistics'),
    badge: t('Usage tab'),
    kind: 'usage',
    action: () => openTab({ kind: 'usage' }),
  })

  // 11. Exam window
  for (const ex of goalExams) {
    const parentNode = nodeById(store, ex.nodeId)
    const nodeTitle = parentNode?.title || ''
    targets.push({
      id: `exam-window:${ex.id}`,
      title: t('Start: {0}', ex.title),
      subtitle: t('Open in the standalone exam window · {0}', nodeTitle),
      badge: t('Exam window'),
      kind: 'examWindow',
      action: () => openExam(ex.id),
    })
  }
  if (goalExams.length === 0 && goalNodes[0]) {
    targets.push({
      id: `exam-window:new`,
      title: t('Start a new exam'),
      subtitle: t('Generate quiz questions for the current goal and enter the exam room'),
      badge: t('Exam window'),
      kind: 'examWindow',
      action: () => newExam(goalNodes[0].id),
    })
  }

  return targets
}

/** Match targets by pinyin initials, full pinyin and text substring */
export function matchOpenTargets(targets: VimOpenTarget[], query: string): VimOpenTarget[] {
  const q = query.trim()
  if (!q) return targets

  const lowerQ = q.toLowerCase()
  const results: Array<{ target: VimOpenTarget; score: number }> = []

  for (const t of targets) {
    // 1. PinyinMatch on title
    try {
      const mTitle = PinyinMatch.match(t.title, q)
      if (mTitle !== false) {
        results.push({ target: t, score: 100 - (Array.isArray(mTitle) ? mTitle[0] : 0) })
        continue
      }
    } catch {
      // Tolerance
    }

    // 2. PinyinMatch on badge (e.g. searching "jiaoxue", "biji", "kaoshi", "shezhi")
    try {
      const mBadge = PinyinMatch.match(t.badge, q)
      if (mBadge !== false) {
        results.push({ target: t, score: 80 - (Array.isArray(mBadge) ? mBadge[0] : 0) })
        continue
      }
    } catch {
      // Tolerance
    }

    // 3. PinyinMatch on subtitle
    if (t.subtitle) {
      try {
        const mSub = PinyinMatch.match(t.subtitle, q)
        if (mSub !== false) {
          results.push({ target: t, score: 60 - (Array.isArray(mSub) ? mSub[0] : 0) })
          continue
        }
      } catch {
        // Tolerance
      }
    }

    // 4. Plain English substring fallback match
    if (t.title.toLowerCase().includes(lowerQ)) {
      results.push({ target: t, score: 50 })
      continue
    }
    if (t.subtitle?.toLowerCase().includes(lowerQ)) {
      results.push({ target: t, score: 30 })
      continue
    }
    if (t.badge?.toLowerCase().includes(lowerQ)) {
      results.push({ target: t, score: 20 })
      continue
    }
  }

  return results.sort((a, b) => b.score - a.score).map((r) => r.target)
}

/* ---------- Global Provider registration and execution interface ---------- */

type OpenTargetsProvider = () => VimOpenTarget[]
let targetsProvider: OpenTargetsProvider | null = null

export function setOpenTargetsProvider(provider: OpenTargetsProvider | null): void {
  targetsProvider = provider
}

export function getOpenTargets(query?: string): VimOpenTarget[] {
  const all = targetsProvider?.() || []
  if (!query) return all
  return matchOpenTargets(all, query)
}

export function executeOpenTarget(query: string): { success: boolean; message?: string } {
  const cleanQ = query.trim()
  if (!cleanQ) {
    return { success: false, message: t('[Please enter a target keyword to open]') }
  }
  const list = getOpenTargets(cleanQ)
  if (list.length === 0) {
    return { success: false, message: t('[No matching target: {0}]', cleanQ) }
  }
  const picked = list[0]
  picked.action()
  return { success: true, message: t('[Opened: {0}]', picked.title.slice(0, 16)) }
}
