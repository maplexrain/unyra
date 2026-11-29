/**
 * file（文件节点）——本地文件或网页的一张「引用卡」。
 *
 * 拓扑上它是最自由的中转：上游可以是文档 / 笔记 / 超级文档 / 试卷 / 课堂，
 * 下游可以接管大纲与文档（网页里的内容常常是下一层的资料）。
 * `toAgentView` 刻意不吐 `whitelist` / `blacklist`（那是渲染侧的噪音过滤规则，
 * 给模型看只会变成无意义的抄写）。
 */

import type { FileData, NodeKindSpec } from '../types'
import { CARD_H } from '../canvasMetrics'
import { isRecord, trimmed } from './shared'

function strList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const out = value.filter((v): v is string => typeof v === 'string' && !!v.trim()).map((v) => v.trim())
  return out.length ? out : undefined
}

function toData(raw: unknown, prev: FileData | null): FileData {
  const src = isRecord(raw) ? raw : {}
  const kind: FileData['fileKind'] = src.fileKind === 'web' || src.fileKind === 'local'
    ? src.fileKind
    : (prev?.fileKind ?? 'web')
  const whitelist = strList(src.whitelist) ?? prev?.whitelist
  const blacklist = strList(src.blacklist) ?? prev?.blacklist
  return {
    fileKind: kind,
    url: (typeof src.url === 'string' ? src.url : (prev?.url ?? '')).trim(),
    ...(src.titleCustomized === true || (src.titleCustomized === undefined && prev?.titleCustomized)
      ? { titleCustomized: true }
      : {}),
    ...(typeof (src.domFilter ?? prev?.domFilter) === 'string'
      ? { domFilter: (src.domFilter ?? prev?.domFilter) as string }
      : {}),
    ...(whitelist ? { whitelist } : {}),
    ...(blacklist ? { blacklist } : {}),
    ...(src.pureMode === true || (src.pureMode === undefined && prev?.pureMode) ? { pureMode: true } : {}),
    ...(typeof (src.cachedContent ?? prev?.cachedContent) === 'string'
      ? { cachedContent: (src.cachedContent ?? prev?.cachedContent) as string }
      : {}),
    ...(typeof (src.cachedAt ?? prev?.cachedAt) === 'number' ? { cachedAt: (src.cachedAt ?? prev?.cachedAt) as number } : {}),
  }
}

export const fileKindSpec: NodeKindSpec<'file'> = {
  kind: 'file',
  label: '文件',
  maxParents: Infinity,
  allowedChildren: ['outline', 'doc', 'note', 'superdoc', 'exam'],

  createData(input) {
    const src = isRecord(input) ? input : {}
    const data = toData(input, null)
    // 没提交 url = 空白文件卡；提交了才要求非空与协议合法
    if (src.url === undefined) return { ok: true, data }
    if (typeof src.url !== 'string' || !trimmed(data.url)) {
      return { ok: false, error: '文件节点需要 url（本地相对路径或 http(s) 链接）' }
    }
    if (data.fileKind === 'web' && !/^(https?|file):/m.test(data.url)) {
      return { ok: false, error: '网页节点的 url 必须是 http(s) 链接' }
    }
    return { ok: true, data }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'file 的 data 必须是对象' }
    const next = toData(patch.data, prev.data)
    if (patch.data.url !== undefined) {
      if (typeof patch.data.url !== 'string' || !trimmed(next.url)) {
        return { ok: false, error: 'file 的 url 不能为空' }
      }
      if (next.fileKind === 'web' && !/^(https?|file):/m.test(next.url)) {
        return { ok: false, error: '网页节点的 url 必须是 http(s) 链接' }
      }
    }
    if (patch.data.fileKind !== undefined && next.fileKind !== 'local' && next.fileKind !== 'web') {
      return { ok: false, error: "file 的 fileKind 只能是 'local' 或 'web'" }
    }
    const diagnostics: string[] = []
    if (next.fileKind === 'local' && /^(https?|file):/m.test(next.url)) {
      diagnostics.push('local 节点带了 http(s) 链接：读盘时会被当作网页处理')
    }
    return { ok: true, data: next, ...(diagnostics.length ? { diagnostics } : {}) }
  },

  agentDoc: {
    summary: '文件节点——本地文件或网页的引用卡；可挂到文档下，也可作为大纲 / 文档的上级。',
    createFields: 'title、data.fileKind（local|web）、data.url',
    updateFields: 'title、data.url、data.domFilter、data.pureMode、data.cachedContent（whitelist/blacklist 不对模型暴露）',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      fileKind: node.data.fileKind,
      url: node.data.url,
      domFilter: node.data.domFilter ?? null,
      pureMode: !!node.data.pureMode,
      cached: !!node.data.cachedContent,
    }
  },

  canvas: {
    width: 208,
    measureHeight() {
      return CARD_H
    },
    present(node) {
      return {
        title: node.title,
        subtitle:
          node.data.fileKind === 'local' ? node.data.url || '未绑定文件' : node.data.url || '未输入网址',
        file: { fileKind: node.data.fileKind, url: node.data.url },
      }
    },
  },
}

