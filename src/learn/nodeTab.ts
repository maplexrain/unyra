/**
 * 「这个节点打开后是什么页签」——**只此一份**的判断。
 *
 * 节点的种类（doc / superdoc / classroom / exam / video / file / web）决定页签形态，
 * 而 `file` 还要再看 `viewer`：带 viewer 的 .html / .lesson.xml / .exam.xml 分别是
 * 超级文档、课堂、试卷，其余才是普通文件。
 *
 * 为什么要抽出来：同一条规则以前散在三处（节点链接跳转、交付账 chip、打开页签的降级路径），
 * 每加一种形态就得三处各补一遍——漏掉的那处表现成「明明有东西，点了却开出一张空白文档」。
 * 现在打开（tabRefFromChip）与可打开性预检（chipResolveProblem）都从这里取，
 * 两边不会再分家。
 */

import type { LearnStore, TabRef } from './types'
import type { NodeRecord } from './v4/types'
import { localPathOfFileNode } from './fileNodeCopy'
import { getNode } from './v4/selectors'

/** 节点 → 页签身份；没有可打开形态的节点（目录、归纳）返回 null */
export function tabRefForNode(store: LearnStore, node: NodeRecord): TabRef | null {
  switch (node.kind) {
    case 'doc':
      return { kind: 'teach', nodeId: node.id }
    case 'superdoc':
      return { kind: 'super', nodeId: node.id }
    case 'exam': {
      const exam = node as NodeRecord<'exam'>
      return {
        kind: 'exam',
        nodeId: exam.id,
        ...(exam.data.attempts[0] ? { attemptId: exam.data.attempts[0].id } : {}),
      }
    }
    case 'classroom':
      return { kind: 'classroom', nodeId: node.id, goalId: node.goalId }
    case 'video': {
      const video = node as NodeRecord<'video'>
      return video.data.videoId
        ? { kind: 'video', nodeId: video.id, videoId: video.data.videoId, goalId: video.goalId }
        : null
    }
    case 'file': {
      const file = node as NodeRecord<'file'>
      if (file.data.viewer === 'superdoc') return { kind: 'super', nodeId: file.id }
      if (file.data.viewer === 'classroom') return { kind: 'classroom', nodeId: file.id, goalId: file.goalId }
      if (file.data.viewer === 'exam') {
        const attempt = file.data.exam?.attempts[0]
        return { kind: 'exam', nodeId: file.id, ...(attempt ? { attemptId: attempt.id } : {}) }
      }
      const path = localPathOfFileNode(store, file)
      return path ? { kind: 'local', path, title: file.title, fileNodeId: file.id, goalId: file.goalId } : null
    }
    case 'web': {
      const web = node as NodeRecord<'web'>
      return {
        kind: 'web',
        url: web.data.url,
        key: 'fn_' + web.id,
        fileNodeId: web.id,
        goalId: web.goalId,
      }
    }
    default:
      return null
  }
}

/**
 * 指向「已经开不出 super 页签的节点」的超级文档页签 id。
 *
 * 用途：Agent 把一份超级文档删掉之后，留着指向空处的页签点开是一片空白，得剪掉。
 * 判据必须是**同一个权威**（tabRefForNode），不能再去认某一种节点形态：
 * 超级文档有 `superdoc` 节点与 `file` + `viewer:'superdoc'` 两种形态，
 * 只认其中一种的写法会把另一种的页签当成「文档已删」，刚开出来就关掉。
 */
export function deadSuperTabIds(store: LearnStore, docArea: LearnStore['docArea']): string[] {
  const out: string[] = []
  for (const group of docArea.groups) {
    for (const tab of group.tabs) {
      const ref = tab.ref
      if (ref.kind !== 'super') continue
      const node = getNode(store, ref.nodeId)
      if (!node) {
        out.push(tab.id)
        continue
      }
      const home = tabRefForNode(store, node)
      if (!(home && home.kind === 'super' && home.nodeId === ref.nodeId)) out.push(tab.id)
    }
  }
  return out
}
