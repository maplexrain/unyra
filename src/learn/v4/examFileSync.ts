/**
 * 试卷文件节点的 XML → 节点缓存同步器。
 *
 * `.exam.xml` 是卷面的事实源，`data.exam` 只是画布 / 考试窗口的同步缓存。
 * agent 写完 XML 只更新了 `viewerMeta.questions`（或只改了文件）时，缓存会落后：
 * 卡面显示 18 题，开始考试却是 0 题。这里把真实 XML 重新解析回节点，保证两边同源。
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import { resolveFileUrlRef } from '../pathAliases'
import { userAbsPath } from '../../lib/storage'
import { readLocalFile } from '../../lib/localFiles'
import { parseExamXml } from '../exam/xml'
import { updateNodeInStore } from './storeOps'
import { renameFileNodeInStore } from './fileRename'

const PLACEHOLDER_TITLE =
  /^(未命名(试卷|课堂|超级文档|文件)?|新(试卷|课堂|超级文档)|新建(试卷|课堂|超级文档)|untitled(\s|$))/i

export interface ExamFileSyncOk {
  ok: true
  store: LearnStore
  changed: boolean
  questionCount: number
  /** 同步后的权威 url（改名了就已是新路径）；回执直接给 agent，不必再猜 */
  url?: string
  renamed?: boolean
  warnings?: string[]
}

export type ExamFileSyncResult = ExamFileSyncOk | { ok: false; error: string }

function examFileNode(store: LearnStore, nodeId: string): NodeRecord<'file'> | null {
  const node = store.nodes[nodeId]
  if (!node || node.kind !== 'file') return null
  const data = (node as NodeRecord<'file'>).data
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'exam' || /\.exam\.xml$/i.test(data.url ?? '')) {
    return node as NodeRecord<'file'>
  }
  return null
}

/** 解析 result 与节点现有 exam 是否等价（不比较 attempts，attempts 只进节点）。 */
function samePaper(a: NodeRecord<'file'>['data']['exam'], b: NodeRecord<'file'>['data']['exam']): boolean {
  if (!a || !b) return false
  return (
    a.examKind === b.examKind &&
    a.level === b.level &&
    a.minutes === b.minutes &&
    JSON.stringify(a.questions) === JSON.stringify(b.questions)
  )
}

export async function syncExamFileNode(store: LearnStore, nodeId: string): Promise<ExamFileSyncResult> {
  const node = examFileNode(store, nodeId)
  if (!node) return { ok: false, error: '这个节点不是试卷文件' }
  const ref = resolveFileUrlRef(node.data.url, { goalId: node.goalId, nodeId: node.id })
  if (!ref) return { ok: false, error: '试卷路径解析不出来；请重新选择文件' }
  const absPath = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
  if (!absPath) return { ok: false, error: '找不到试卷文件在磁盘上的位置' }

  const read = await readLocalFile(absPath)
  if (!read.ok) return { ok: false, error: read.error || '读取试卷文件失败' }
  const parsed = parseExamXml(read.content)
  if (!parsed.ok) return { ok: false, error: `试卷 XML 解析失败：${parsed.error}` }

  const attempts = node.data.exam?.attempts ?? []
  const nextExam = { ...parsed.paper, attempts }
  const xmlTitle = parsed.paper.title?.trim()
  const shouldRename =
    Boolean(xmlTitle) &&
    PLACEHOLDER_TITLE.test(node.title.trim()) &&
    xmlTitle !== node.title.trim()
  const metaOutdated =
    node.data.viewerMeta?.questions !== parsed.paper.questions.length ||
    node.data.viewerMeta?.attempts !== attempts.length ||
    node.data.viewerMeta?.examKind !== parsed.paper.examKind ||
    node.data.viewerMeta?.level !== parsed.paper.level ||
    node.data.viewerMeta?.minutes !== parsed.paper.minutes ||
    node.data.contentEmpty !== (parsed.paper.questions.length === 0)
  if (samePaper(node.data.exam, nextExam) && !metaOutdated && !shouldRename) {
    return { ok: true, store, changed: false, questionCount: parsed.paper.questions.length }
  }

  const meta = {
    ...(node.data.viewerMeta ?? {}),
    questions: parsed.paper.questions.length,
    attempts: attempts.length,
    examKind: parsed.paper.examKind,
    level: parsed.paper.level,
    minutes: parsed.paper.minutes,
  }
  const written = updateNodeInStore(store, node.id, {
    data: {
      viewer: 'exam',
      exam: nextExam,
      viewerMeta: meta,
      contentEmpty: parsed.paper.questions.length === 0,
    },
  })
  if (!written.ok) return { ok: false, error: written.error }

  /*
   * 内容生成后 agent 往往只把卷名写进 XML 的 title 属性，节点还叫「未命名试卷」。
   * 这里按卷名补一次真实改名（同步重命名磁盘文件），只在占位标题上做，不覆盖用户
   * 自己起的名字；改失败不影响卷面同步。
   */
  let nextStore = written.store
  const warnings: string[] = []
  let renamedUrl: string | undefined
  let renamed = false
  if (shouldRename && xmlTitle) {
    const r = await renameFileNodeInStore(nextStore, node.id, xmlTitle)
    if (r.ok) {
      nextStore = r.store
      renamed = true
      renamedUrl = r.url
      if (r.warnings?.length) warnings.push(...r.warnings)
    } else {
      // 改名失败不能当作「已同步」：节点还指着旧名，下次打开就是路径找不到
      warnings.push(`卷面已写入，但改名没成功：${r.error}`)
    }
  }
  const afterUrl = (nextStore.nodes[node.id] as NodeRecord<'file'> | undefined)?.data.url
  return {
    ok: true,
    store: nextStore,
    changed: true,
    questionCount: parsed.paper.questions.length,
    ...(renamedUrl ?? afterUrl ? { url: renamedUrl ?? afterUrl } : {}),
    renamed,
    ...(warnings.length ? { warnings } : {}),
  }
}
