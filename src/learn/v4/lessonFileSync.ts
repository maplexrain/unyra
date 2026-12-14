/**
 * 课堂文件节点（`.lesson.xml`）→ 节点摘要的同步器。
 *
 * 和试卷一样，XML 是事实源：agent 写完文件后如果只更新了文件、没写
 * `viewerMeta.scenes`，画布会一直把课堂当空壳。这里在启动 / 打开卡面时补一次。
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import { resolveFileUrlRef } from '../pathAliases'
import { userAbsPath } from '../../lib/storage'
import { readLocalFile } from '../../lib/localFiles'
import { parseLessonXml } from '../classroom/xml'
import { updateNodeInStore } from './storeOps'
import { renameFileNodeInStore } from './fileRename'

const PLACEHOLDER_TITLE = /^(未命名(课堂|文件)?|新课堂|新建课堂|untitled(\s|$))/i

function lessonFileNode(store: LearnStore, nodeId: string): NodeRecord<'file'> | null {
  const node = store.nodes[nodeId]
  if (!node || node.kind !== 'file') return null
  const data = (node as NodeRecord<'file'>).data
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  if (data.viewer === 'classroom' || /\.lesson\.xml$/i.test(data.url ?? '')) {
    return node as NodeRecord<'file'>
  }
  return null
}

export interface LessonFileSyncOk {
  ok: true
  store: LearnStore
  changed: boolean
  sceneCount: number
  /** 同步后的权威 url（改名了就已是新路径）；回执直接给 agent，不必再猜 */
  url?: string
  renamed?: boolean
  warnings?: string[]
}

export type LessonFileSyncResult = LessonFileSyncOk | { ok: false; error: string }

export async function syncLessonFileNode(
  store: LearnStore,
  nodeId: string,
): Promise<LessonFileSyncResult> {
  const node = lessonFileNode(store, nodeId)
  if (!node) return { ok: false, error: '这个节点不是课堂文件' }
  const ref = resolveFileUrlRef(node.data.url, { goalId: node.goalId, nodeId: node.id })
  if (!ref) return { ok: false, error: '课堂路径解析不出来；请重新选择文件' }
  const absPath = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
  if (!absPath) return { ok: false, error: '找不到课堂文件在磁盘上的位置' }

  const read = await readLocalFile(absPath)
  if (!read.ok) return { ok: false, error: read.error || '读取课堂文件失败' }
  const parsed = parseLessonXml(read.content)
  if (!parsed.ok) return { ok: false, error: `课堂 XML 解析失败：${parsed.error}` }

  const scenes = parsed.course.scenes.length
  const empty = scenes === 0
  const xmlTitle = parsed.course.title?.trim()
  const shouldRename =
    Boolean(xmlTitle) &&
    !/^(课堂|未命名课堂|新课堂)$/i.test(xmlTitle) &&
    PLACEHOLDER_TITLE.test(node.title.trim()) &&
    xmlTitle !== node.title.trim()
  const metaOutdated =
    node.data.viewerMeta?.scenes !== scenes ||
    node.data.contentEmpty !== empty ||
    node.data.viewer !== 'classroom'
  if (!metaOutdated && !shouldRename) return { ok: true, store, changed: false, sceneCount: scenes }

  const written = updateNodeInStore(store, node.id, {
    data: {
      viewer: 'classroom',
      viewerMeta: { ...(node.data.viewerMeta ?? {}), scenes },
      contentEmpty: empty,
    },
  })
  if (!written.ok) return { ok: false, error: written.error }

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
      warnings.push(`课堂内容已写入，但改名没成功：${r.error}`)
    }
  }
  const afterUrl = (nextStore.nodes[node.id] as NodeRecord<'file'> | undefined)?.data.url
  return {
    ok: true,
    store: nextStore,
    changed: true,
    sceneCount: scenes,
    ...(renamedUrl ?? afterUrl ? { url: renamedUrl ?? afterUrl } : {}),
    renamed,
    ...(warnings.length ? { warnings } : {}),
  }
}
