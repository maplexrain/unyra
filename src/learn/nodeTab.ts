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