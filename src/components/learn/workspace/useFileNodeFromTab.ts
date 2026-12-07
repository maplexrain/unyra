/**
 * 「把当前文件页签生成节点」的完整动作：
 *
 * 1. 把原文件复制进当前目标的 `files/`（见 learn/v4/fileOps 的哈希去重）；
 * 2. 在拓扑图建一张引用**副本**的文件卡，把未绑定期间攒下的标注 / OCR 缓存一起带上；
 * 3. 关掉原来那枚浏览页签，打开文件节点自己的页签（`ref.fileNodeId` 指回节点）。
 *
 * 复制是异步的，所以入口返回 Promise；页签右键、PDF 右键与「未绑定先建节点」的
 * 标记闸门都等这一份结果。建完不抢着弹拓扑浮层——用户要的是继续看这份文件。
 */
import { useCallback } from 'react'
import type { Annotation, LearnStore, TabRef } from '../../../learn/types'
import type { FileOcrCache } from '../../../learn/v4/model'
import type { NodeRecord } from '../../../learn/v4/types'
import { makeFileNodeFromPath } from '../../../learn/fileNode'
import { ensureFileNodeCopy } from '../../../learn/fileNodeCopy'
import { fileNameOf } from '../../../learn/tabs'
import { userAbsPath } from '../../../lib/storage'
import { goalFilesDir, uploadGoalFileWithHash } from '../../../learn/v4/fileOps'
import { updateFileNode } from '../../../learn/v4/view'
import { readLocalFileBytes } from '../../../lib/localFiles'
import { mergeOcrCaches } from '../pdf/pdfOcrCache'
import { requestStructFocus } from './structFocusStore'
import { t } from '../../../i18n'

export interface FileNodeSeed {
  annotations?: Annotation[]
  ocrCache?: FileOcrCache
}

export interface FileNodeContext {
  tabId?: string
  groupId?: string
}

export interface FileNodeReady {
  nodeId: string
  goalId: string
  /** 副本的磁盘绝对路径（拿不到数据根时退回「相对当前用户」路径，PdfDocView 仍能读） */
  absPath: string
  title: string
  created: boolean
}

export interface FileNodeDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  openTab: (ref: TabRef) => void
  closeTab: (
    groupId: string,
    tabId: string,
    target: 'self' | 'others' | 'right' | 'all',
    opts?: { confirm?: boolean; skipDirty?: boolean },
  ) => void
}

const normalizePath = (p: string): string => p.trim().replace(/\\/g, '/').toLowerCase()

function existingNodeOf(store: LearnStore, goalId: string, path: string): NodeRecord<'file'> | undefined {
  const key = normalizePath(path)
  return Object.values(store.nodes).find((n) => {
    if (n.kind !== 'file' || n.goalId !== goalId) return false
    const data = (n as NodeRecord<'file'>).data
    if (data.fileKind !== 'local') return false
    return (!!data.sourcePath && normalizePath(data.sourcePath) === key) || normalizePath(data.url) === key
  }) as NodeRecord<'file'> | undefined
}

/** 节点内 `files/{name}` → 可打开的磁盘路径 */
function absOfNode(store: LearnStore, node: NodeRecord<'file'>): string {
  // 旧口径文件卡直接存绝对路径：原样打开，别把它拼进 docs/.../files/
  if (/^[a-zA-Z]:[/\\]|^\//.test(node.data.url)) return node.data.url
  const dir = goalFilesDir(store, node.goalId)
  const fileName = node.data.url.replace(/^files\//, '')
  const rel = dir ? `${dir}/${fileName}` : node.data.url
  return userAbsPath(rel) ?? rel
}

const annotationKey = (a: Annotation): string =>
  a.id ?? `${a.term}\u0000${a.pageNum ?? 0}\u0000${a.body ?? ''}`

/**
 * 复用旧卡时把「未绑定期间攒下的标注 / OCR」并进去。
 *
 * 之前 reuse 直接打开旧卡、完全忽略 seed：用户在外面的原文件上识别了一堆页，
 * 一点「生成节点」却看见旧卡那份空缓存，表现就是「缓存莫名其妙没了」。
 */
function mergeSeedIntoNode(
  store: LearnStore,
  node: NodeRecord<'file'>,
  seed: FileNodeSeed | undefined,
): { store: LearnStore; node: NodeRecord<'file'> } {
  if (!seed) return { store, node }
  const patch: { annotations?: Annotation[]; ocrCache?: FileOcrCache } = {}
  if (seed.annotations?.length) {
    const byKey = new Map<string, Annotation>()
    for (const a of node.data.annotations ?? []) byKey.set(annotationKey(a), a)
    // seed 是当前这次阅览的最新一份：同一身份直接替换
    for (const a of seed.annotations) byKey.set(annotationKey(a), a)
    patch.annotations = Array.from(byKey.values())
  }
  if (seed.ocrCache && Object.keys(seed.ocrCache.pages).length) {
    patch.ocrCache = mergeOcrCaches(node.data.ocrCache, seed.ocrCache)
  }
  if (patch.annotations === undefined && patch.ocrCache === undefined) return { store, node }
  const r = updateFileNode(store, node.id, patch)
  if ('error' in r) return { store, node }
  const next = r.store.nodes[node.id]
  if (!next || next.kind !== 'file') return { store, node }
  return { store: r.store, node: next as NodeRecord<'file'> }
}

export function useFileNodeFromTab({ getLatest, set, onToast, openTab, closeTab }: FileNodeDeps) {
  return useCallback(
    async (
      path: string,
      title: string,
      seed?: FileNodeSeed,
      ctx?: FileNodeContext,
    ): Promise<FileNodeReady | null> => {
      const before = getLatest()
      const goalId = before.activeGoalId
      if (!goalId) {
        onToast(t('先建一个学习目标，才有节点宇宙可看'))
        return null
      }

      // 同一份源文件已经建过卡：不再复制一次，直接把原页签换成节点页签。
      // 卡上 `files/{名}` 若在磁盘上缺了（旧版没复制 / 复制到了旧 docs 路径），先自愈。
      const reuse = async (base: LearnStore, node: NodeRecord<'file'>): Promise<FileNodeReady | null> => {
        // 先把这次阅览攒下的标注 / OCR 并进旧卡：reuse 不能把 seed 丢掉
        const merged = mergeSeedIntoNode(base, node, seed)
        if (merged.store !== base) set(merged.store)
        const copy = await ensureFileNodeCopy(merged.store, merged.node)
        if ('error' in copy) {
          onToast(copy.error)
          return null
        }
        if (copy.store !== merged.store) set(copy.store)
        if (ctx?.tabId && ctx.groupId) closeTab(ctx.groupId, ctx.tabId, 'self', { confirm: false })
        openTab({
          kind: 'local',
          path: copy.absPath,
          title: merged.node.title || title,
          fileNodeId: merged.node.id,
          goalId: merged.node.goalId,
        })
        onToast(t('这份文件已经是节点「{0}」', merged.node.title || title))
        requestStructFocus(merged.node.goalId, merged.node.id)
        return {
          nodeId: merged.node.id,
          goalId: merged.node.goalId,
          absPath: copy.absPath,
          title: merged.node.title || title,
          created: false,
        }
      }

      const existing = existingNodeOf(before, goalId, path)
      if (existing) return reuse(before, existing)

      const bytes = await readLocalFileBytes(path)
      if (!bytes.ok) {
        onToast(bytes.error ?? t('读不到这个文件'))
        return null
      }
      const uploaded = await uploadGoalFileWithHash(before, goalId, {
        name: fileNameOf(path) || title,
        data: bytes.bytes,
        mimeType: bytes.mime,
      })
      if ('error' in uploaded) {
        onToast(t('复制到目标文件目录失败：{0}', uploaded.error))
        return null
      }

      // 复制是异步的：这期间 store 可能已经有别的改动，建卡必须落在**最新**那份上；
      // 也顺手再查一次重名，避免并发两次右键各建一张卡。
      const latest = getLatest()
      const raced = existingNodeOf(latest, goalId, path)
      if (raced) return reuse(latest, raced)

      const made = makeFileNodeFromPath(latest, {
        path,
        storedUrl: uploaded.url,
        title,
        goalId,
        annotations: seed?.annotations,
        ocrCache: seed?.ocrCache,
      })
      if (!made.ok) {
        onToast(t(made.error))
        return null
      }
      set(made.store)
      const name = made.store.nodes[made.nodeId]?.title ?? title
      const node = made.store.nodes[made.nodeId] as NodeRecord<'file'>
      const absPath = absOfNode(made.store, node)

      // 先关原浏览页签，再开节点页签：两枚不要同时压在页签栏里
      if (ctx?.tabId && ctx.groupId) closeTab(ctx.groupId, ctx.tabId, 'self', { confirm: false })
      openTab({ kind: 'local', path: absPath, title: name, fileNodeId: made.nodeId, goalId })
      onToast(
        made.created
          ? t('已复制到目标文件目录，并把「{0}」放进节点宇宙', name)
          : t('这份文件已经是节点「{0}」', name),
      )
      requestStructFocus(made.goalId, made.nodeId)
      return { nodeId: made.nodeId, goalId: made.goalId, absPath, title: name, created: made.created }
    },
    [getLatest, set, onToast, openTab, closeTab],
  )
}
