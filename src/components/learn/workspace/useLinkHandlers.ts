/*
 * 这个文件负责：文档正文里自定义协议的点击跳转——
 * unyra:nodes（节点对应的页签）、unyra:super（超级文档），以及相对路径的 markdown 文件。
 *
 * 渲染层不认识 store 与页签，链接被点时只把解析结果交回来；这一层把结果
 * 落成「开哪个页签、滚到哪里、找不到时说什么」。处理器都是 effect 注册、
 * 卸载时注销的（见 lib/nodeLink 的模块级单槽），宿主传进来的回调变了就重挂。
 */

import { useEffect } from 'react'
import type { LearnStore, TabRef } from '../../../learn/types'
import type { NodeRecord } from '../../../learn/v4/types'
import { getAllNodes, getChildren, getNode, getNodeOfKind } from '../../../learn/v4/selectors'
import { focusedTab } from '../../../learn/groups'
import { localPathOfFileNode } from '../../../learn/fileNodeCopy'
import { wsRefOfRel, wsRelOfTab } from '../../../learn/workspace'
import { needleForDoc, locateNeedle } from '../../../lib/docDom'
import { setNodeLinkHandler, setSuperLinkHandler, setMarkdownPathHandler } from '../../../lib/nodeLink'
import { resolveLocalPath } from '../../../lib/localFiles'
import { t } from '../../../i18n'

/** 链接跳转需要的宿主能力（openTab 是文档区「现在看什么」的唯一入口） */
export interface LinkHandlersDeps {
  getLatest: () => LearnStore
  openTab: (ref: TabRef) => void
  onToast: (msg: string) => void
}

/**
 * 一个节点对应的页签。节点的「主内容」是什么，就开什么：
 * 文档节点开教学文档、文件节点按磁盘路径打开、超级文档 / 试卷 / 课堂 / 视频
 * 各开各的页签；网页节点开网页；目录节点没有页签。
 */
function tabRefForNode(store: LearnStore, node: NodeRecord): TabRef | null {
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
      if (file.data.viewer === 'superdoc') {
        return { kind: 'super', nodeId: file.id }
      }
      if (file.data.viewer === 'classroom') {
        return { kind: 'classroom', nodeId: file.id, goalId: file.goalId }
      }
      if (file.data.viewer === 'exam') {
        const attempt = file.data.exam?.attempts[0]
        return { kind: 'exam', nodeId: file.id, ...(attempt ? { attemptId: attempt.id } : {}) }
      }
      const path = localPathOfFileNode(store, file)
      return path
        ? { kind: 'local', path, title: file.title, fileNodeId: file.id, goalId: file.goalId }
        : null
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

/** 注册节点 / 超级文档 / markdown 文件链接的跳转。没有返回值：注册即生效，卸载随 effect 清理。 */
export function useLinkHandlers({ getLatest, openTab, onToast }: LinkHandlersDeps) {
  /**
   * 注册节点链接（unyra:nodes/id）的点击跳转：打开这个节点对应的页签。
   *
   * 尾巴上的跳转说明（#L12 / #L12-L20 / @选中的文字，见 lib/nodeLink 的 parseNodeHref）：
   * 「打开那份文档，并滚到那一行、选中那一段」。定位文字按**源文**算（行号说的是源文的行），
   * 开页签之后交给 locateNeedle——它自带重试，因为换页签到渲染完成有一拍。
   * 用 fallbackRatio 兜底：表格、代码块这类行拍平之后可能对不上文字，那时按位置滚过去。
   */
  useEffect(() => {
    setNodeLinkHandler(({ nodeId, line, endLine, select }) => {
      const s = getLatest()
      const node = getNode(s, nodeId)
      if (!node) {
        onToast(t('链接指向的节点已不存在'))
        return
      }
      const ref = tabRefForNode(s, node)
      if (!ref) {
        onToast(t('链接指向的节点没有可直接打开的页签'))
        return
      }
      const content = node.kind === 'doc' ? (node as NodeRecord<'doc'>).data.teaching : ''
      const jump =
        content && (line !== undefined || endLine !== undefined || select)
          ? needleForDoc(content, { line, endLine, select })
          : null
      openTab(ref)
      if (jump && (jump.needle || jump.fallbackRatio !== undefined)) {
        void locateNeedle(jump.needle ?? '', jump.fallbackRatio)
      }
    })
    return () => setNodeLinkHandler(null)
  }, [getLatest, openTab, onToast])

  /**
   * 注册超级文档链接（unyra:super/…）的点击跳转。
   *
   * 两个来源共用这一个处理器：教学文档 / 笔记渲染里的链接（MarkdownView 拦截），
   * 以及超级文档 iframe 里的链接（BRIDGE 拦截后经 onSuperLink 转回来）。
   * 链接里没写 nodeId 就是「当前这份超级文档所在的节点」——超级文档链接最常见的
   * 用法就是实验之间互相引用；指名不存在的文档给一句明确的话，不开空页签。
   */
  useEffect(() => {
    setSuperLinkHandler(({ nodeId, name }) => {
      const s = getLatest()
      const cur = focusedTab(s.docArea)?.ref
      const owner = nodeId ?? (cur?.kind === 'super' ? cur.nodeId : s.activeNodeId)
      if (!owner) {
        onToast(t('链接要落在某个知识点上，先打开一个节点'))
        return
      }
      // 新链接先按 nodeId 找；老链接里写的是「宿主 + 名字」，按同 goal 的超级文档文件兜底
      const byId =
        (nodeId ? getNodeOfKind(s, nodeId, 'superdoc') : undefined) ??
        (nodeId
          ? getNodeOfKind(s, nodeId, 'file')?.data.viewer === 'superdoc'
            ? getNode(s, nodeId)
            : undefined
          : undefined)
      const byName = byId
        ? undefined
        : getChildren(s, owner, 'superdoc').find((sd) => sd.title === name) ??
          getChildren(s, owner, 'file').find(
            (f) => f.data.viewer === 'superdoc' && f.title === name,
          )
      const superId = byId?.id ?? byName?.id
      if (!superId) {
        onToast(t('没有叫「{0}」的超级文档', name))
        return
      }
      openTab({ kind: 'super', nodeId: superId })
    })
    return () => setSuperLinkHandler(null)
  }, [getLatest, openTab, onToast])

  /**
   * 注册相对路径的 markdown 文件链接（`[docs/README.md](docs/README.md)`）。
   *
   * 分两种来源：
   * - **外部文件**（当前页签是本地文件）：相对**它所在目录**解析路径，开一个本地文件
   *   页签——repo 的 README 互相引用就是这么写的；
   * - **内部文档**（节点教学文档 / 笔记）：没有「当前目录」可依，改按路径的文件名
   *   匹配同名笔记，匹配不到就明说——装作能开、开出来却是空的才是最糟的。
   */
  useEffect(() => {
    setMarkdownPathHandler((raw) => {
      const s = getLatest()
      const cur = focusedTab(s.docArea)?.ref
      if (cur?.kind === 'local') {
        openTab({ kind: 'local', path: resolveLocalPath(cur.path, raw) })
        return
      }
      if (cur?.kind === 'ws') {
        // 工作区内部文件里的相对链接（`[x](src/y.md)`）：按它所在目录解析，
        // 落点仍是**内部文件页签**——解析出界（不在任何工作区里）就落到下面的兜底
        const rel = wsRelOfTab(s, cur)
        const ref = rel ? wsRefOfRel(s, resolveUserRel(rel, raw)) : null
        if (ref) {
          openTab(ref)
          return
        }
      }
      const name = raw.split(/[\\/]/).pop()?.trim() ?? ''
      const hit = getAllNodes(s).find((n) => n.kind === 'file' && n.title === name)
      const file = hit ? getNodeOfKind(s, hit.id, 'file') : undefined
      if (file) {
        const path = localPathOfFileNode(s, file)
        if (path) {
          openTab({ kind: 'local', path, title: file.title, fileNodeId: file.id, goalId: file.goalId })
          return
        }
      }
      onToast(t('没有找到「{0}」这份 Markdown 文件', name))
    })
    return () => setMarkdownPathHandler(null)
  }, [getLatest, openTab, onToast])
}

/**
 * 在「相对当前用户」的路径上解析一条相对链接（工作区文件里的 `[x](src/y.md)`）。
 * 只做纯字符串的目录拼接与 `..` 归并；越出数据根由调用方的反查（wsRefOfRel）兜住。
 */
function resolveUserRel(fromRel: string, raw: string): string {
  const dir = fromRel.slice(0, Math.max(0, fromRel.lastIndexOf('/')))
  const segs = (dir + '/' + raw.replace(/\\/g, '/')).split('/')
  const out: string[] = []
  for (const seg of segs) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      out.pop()
      continue
    }
    out.push(seg)
  }
  return out.join('/')
}
