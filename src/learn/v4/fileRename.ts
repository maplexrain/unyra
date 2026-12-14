/**
 * 文件节点改名 = 节点标题 + 真实文件 + 文件清单 + 已开页签，四处一起改。
 *
 * 只处理本地文件；网页节点改名仍只改卡面标题。路径范围支持 `@files/…`、
 * `@workspace/…` 与旧绝对路径——绝对路径只在原目录内改名，不跨目录搬。
 *
 * 关键约束：
 * - 同一真实文件可能被多张文件卡引用：改名后把所有指向它的卡的 url 一起换掉，
 *   不能把别人的引用搞断；
 * - 先移动文件再改 store；移动失败就原样返回错误，节点标题不动；
 * - `@files` 下还要同步 manifest，失败时把文件挪回去，避免「盘上叫 B、清单叫 A」。
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import { commitGraphInStore } from './storeOps'
import { getV4Graph } from './selectors'
import { updateNode } from './ops'
import { canonicalFileUrl, fileNameFromPath, isAbsolutePath, parseAlias, resolveFileUrlRef } from '../pathAliases'
import { userAbsPath } from '../../lib/storage'
import { native } from '../../lib/native'
import { readGoalFilesManifest, writeGoalFilesManifest } from './fileOps'
import type { NodePatch } from './types'
import { tabKey } from '../tabs'

export interface RenameFileNodeOk {
  ok: true
  store: LearnStore
  title: string
  url: string
  absPath: string
  /** 文件已移动、但有卡没跟上（或清单/页签没同步）时的人话说明；调用方必须把它带进回执 */
  warnings?: string[]
}

export type RenameFileNodeResult = RenameFileNodeOk | { ok: false; error: string }

function normalizedPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function extOfName(name: string): string {
  return name.match(/(\.(?:lesson|exam)\.xml|\.[^.]+)$/i)?.[0]?.toLowerCase() ?? ''
}

function stripKnownExt(name: string): string {
  return name.replace(/\.(lesson\.xml|exam\.xml|markdown|md|txt|tex|docx|html?)$/i, '')
}

/**
 * 用户输入的标题 → 新文件名。
 * 带后缀就按用户写的；不带就继承旧文件后缀（含 `.lesson.xml` / `.exam.xml` 复合后缀）。
 */
export function renameTitleToFileName(title: string, oldName: string): string {
  const raw = title.trim().replace(/[\\/]/g, '_').replace(/[<>:"|?*\x00-\x1f]/g, '_').trim()
  const safe = raw || stripKnownExt(oldName) || 'file'
  const hasExt = /\.(lesson\.xml|exam\.xml|markdown|md|txt|tex|docx|html?)$/i.test(safe)
  return hasExt ? safe : `${safe}${extOfName(oldName)}`
}

/** 卡面标题：结构文件（试卷 / 课堂 / 超级文档）不把扩展名塞进标题，普通文件跟文件名走 */
function titleForRenamedFile(fileName: string, viewer: NodeRecord<'file'>['data']['viewer']): string {
  if (viewer) return stripKnownExt(fileName)
  return fileName
}

function withSuffix(name: string, n: number): string {
  const ext = extOfName(name)
  const stem = ext ? name.slice(0, -ext.length) : name
  return `${stem} (${n})${ext}`
}

async function targetNameIsFree(absPath: string): Promise<boolean> {
  try {
    const stat = await native().files.stat(absPath)
    if (!stat.ok) return true
    return stat.exists === false
  } catch {
    return true
  }
}

async function uniqueTargetPath(absPath: string): Promise<string> {
  const slash = Math.max(absPath.lastIndexOf('/'), absPath.lastIndexOf('\\'))
  const dir = slash >= 0 ? absPath.slice(0, slash) : ''
  const name = slash >= 0 ? absPath.slice(slash + 1) : absPath
  let candidate = absPath
  for (let n = 2; n <= 99; n++) {
    if (await targetNameIsFree(candidate)) return candidate
    candidate = `${dir ? dir + (absPath.includes('\\') ? '\\' : '/') : ''}${withSuffix(name, n)}`
  }
  throw new Error('同名文件太多，无法改名')
}

function joinDir(absPath: string, fileName: string): string {
  const slash = Math.max(absPath.lastIndexOf('/'), absPath.lastIndexOf('\\'))
  if (slash < 0) return fileName
  return `${absPath.slice(0, slash + 1)}${fileName}`
}

function aliasUrlOf(oldUrl: string, newFileName: string): string {
  const parsed = parseAlias(oldUrl)
  if (!parsed) return oldUrl
  const parts = parsed.rest.split('/').filter(Boolean)
  parts.pop()
  return `@${parsed.alias}/${[...parts, newFileName].join('/')}`
}

/** 页签里指向这份文件的本地页签：路径、标题与页签 id 一起换掉（id 由 tabKey 算出） */
function patchLocalTabs(store: LearnStore, nodeId: string, oldAbs: string, newAbs: string, title: string): LearnStore {
  const oldKey = normalizedPath(oldAbs)
  const renames = new Map<string, string>()
  let changed = false
  const groups = store.docArea.groups.map((group) => {
    let groupChanged = false
    const tabs = group.tabs.map((tab) => {
      const ref = tab.ref
      if (ref.kind !== 'local') return tab
      const sameNode = ref.fileNodeId === nodeId
      const samePath = normalizedPath(ref.path) === oldKey
      if (!sameNode && !samePath) return tab
      groupChanged = true
      changed = true
      const nextRef = { ...ref, path: newAbs, title }
      const nextId = tabKey(nextRef)
      if (nextId !== tab.id) renames.set(tab.id, nextId)
      return { ...tab, id: nextId, ref: nextRef }
    })
    if (!groupChanged) return group
    return {
      ...group,
      tabs,
      ...(group.active && renames.has(group.active) ? { active: renames.get(group.active)! } : {}),
    }
  })
  if (!changed) return store
  const docArea = { ...store.docArea, groups }
  if (!renames.size || !store.docArea.tabOwners) return { ...store, docArea }
  const tabOwners = Object.fromEntries(
    Object.entries(store.docArea.tabOwners).map(([owner, ids]) => [
      owner,
      Array.from(new Set(ids.map((id) => renames.get(id) ?? id))),
    ]),
  )
  return { ...store, docArea: { ...docArea, tabOwners } }
}

export async function renameFileNodeInStore(
  store: LearnStore,
  nodeId: string,
  title: string,
): Promise<RenameFileNodeResult> {
  const node = store.nodes[nodeId] as NodeRecord<'file'> | undefined
  if (!node || node.kind !== 'file') return { ok: false, error: '这个文件节点已经不在了' }
  const value = title.trim()
  if (!value) return { ok: false, error: '节点标题不能为空' }
  if (node.data.fileKind === 'web') {
    return { ok: false, error: '网页节点不移动磁盘文件，只改标题' }
  }

  const url = canonicalFileUrl(node.data.url)
  if (!url) return { ok: false, error: '这个文件节点还没有绑定路径' }
  const ref = resolveFileUrlRef(url, { goalId: node.goalId, nodeId: node.id })
  if (!ref) return { ok: false, error: '这个文件节点的路径解析不出来；请重新设置路径' }

  const oldAbs = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
  if (!oldAbs) return { ok: false, error: '找不到这个文件在磁盘上的位置' }

  const oldName = fileNameFromPath(url) || (oldAbs.split(/[\\/]/).pop() ?? '')
  const desiredName = renameTitleToFileName(value, oldName)
  let newAbs = joinDir(oldAbs, desiredName)
  if (normalizedPath(newAbs) !== normalizedPath(oldAbs)) {
    try {
      newAbs = await uniqueTargetPath(newAbs)
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '无法生成新文件名' }
    }
  }
  const newName = newAbs.split(/[\\/]/).pop() ?? desiredName

  if (normalizedPath(newAbs) !== normalizedPath(oldAbs)) {
    try {
      const stat = await native().files.stat(oldAbs)
      if (!stat.ok || stat.exists === false) {
        return { ok: false, error: '磁盘上的文件已经不在了，无法改名；请重新选择文件' }
      }
    } catch {
      return { ok: false, error: '读取原文件失败，无法改名' }
    }
    const moved = await native().files.move(oldAbs, newAbs)
    if (!moved.ok) return { ok: false, error: `改名失败：无法移动「${oldName}」${moved.error ? '：' + moved.error : ''}` }
  }

  // `@files` 的清单跟着改；失败就把文件挪回去，保持盘上与清单一致
  if (parseAlias(url)?.alias === 'files') {
    const manifest = await readGoalFilesManifest(store, node.goalId)
    const parsed = parseAlias(url)
    const oldRel = (parsed?.rest ?? '').replace(/\\/g, '/')
    const oldBase = fileNameFromPath(url)
    const entry = manifest.files.find((f) => {
      const name = f.fileName.replace(/\\/g, '/').toLowerCase()
      return name === oldRel.toLowerCase() || name === oldBase.toLowerCase()
    })
    if (entry) {
      const dir = oldRel.includes('/') ? oldRel.slice(0, oldRel.lastIndexOf('/')) : ''
      const entryName = entry.fileName.replace(/\\/g, '/').includes('/')
        ? `${dir ? dir + '/' : ''}${newName}`
        : newName
      const next = {
        ...manifest,
        files: manifest.files.map((f) =>
          f === entry ? { ...f, fileName: entryName, originalName: newName } : f,
        ),
      }
      const written = await writeGoalFilesManifest(store, node.goalId, next)
      if (!written) {
        if (normalizedPath(newAbs) !== normalizedPath(oldAbs)) await native().files.move(newAbs, oldAbs)
        return { ok: false, error: '更新文件清单失败，改名已回滚' }
      }
    }
  }

  const newUrl = isAbsolutePath(url) || !parseAlias(url) ? newAbs : aliasUrlOf(url, newName)
  /* URL 已经能说明是结构文件时，即使旧节点漏了 viewer 也不要把 .exam.xml 写进标题 */
  const viewer =
    node.data.viewer ??
    (/\.exam\.xml$/i.test(newName) ? 'exam' : /\.lesson\.xml$/i.test(newName) ? 'classroom' : undefined)
  const newTitle = titleForRenamedFile(newName, viewer)

  // 所有指向同一真实文件的文件卡一起换 url；只有被改名的那张改标题
  let state = getV4Graph(store)
  const warnings: string[] = []
  for (const rec of Object.values(state.nodes)) {
    if (rec.kind !== 'file') continue
    const data = (rec as NodeRecord<'file'>).data
    if (data.fileKind === 'web') continue
    const recRef = resolveFileUrlRef(data.url, { goalId: rec.goalId, nodeId: rec.id })
    const recAbs = recRef ? (recRef.kind === 'absolute' ? recRef.path : userAbsPath(recRef.path)) : null
    if (!recAbs || normalizedPath(recAbs) !== normalizedPath(oldAbs)) continue
    // 同一份文件可能被不同写法的卡引用（@files / @workspace / 绝对路径）：各自保留原来的别名。
    const recNewUrl = isAbsolutePath(data.url) || !parseAlias(data.url) ? newAbs : aliasUrlOf(data.url, newName)
    const patch: NodePatch = {
      ...(rec.id === nodeId ? { title: newTitle } : {}),
      data: {
        url: recNewUrl,
        ...(rec.id === nodeId ? { titleCustomized: true } : {}),
      },
    }
    const r = updateNode(state, rec.id, patch)
    if (!r.ok) {
      /*
       * 文件已经挪到 newAbs 了，这之后的失败再回 ok:false 会让调用方拿旧 store 落盘，
       * 节点就永远指向一个不存在的旧路径（用户点开「路径有问题，找不到了」）。
       * 所以只跳过这一张卡并留痕，不许把已经发生的移动丢掉。
       */
      warnings.push(`文件已改名为「${newName}」，但节点 ${rec.id} 的路径没跟上：${r.error}`)
      continue
    }
    state = r.state
  }
  const patched = state.nodes[nodeId] as NodeRecord<'file'> | undefined
  const patchedRef = patched ? resolveFileUrlRef(patched.data.url, { goalId: patched.goalId, nodeId: patched.id }) : null
  const patchedAbs = patchedRef ? (patchedRef.kind === 'absolute' ? patchedRef.path : userAbsPath(patchedRef.path)) : ''
  if (!patchedAbs || normalizedPath(patchedAbs) !== normalizedPath(newAbs)) {
    // 连被改名的这张都没跟上：文件已移动，必须让调用方看到真实的错误，而不是假装成功
    return {
      ok: false,
      error: `文件已移动到「${newAbs}」，但节点路径没更新（${warnings[0] ?? '节点写入被拒'}）；请重新选择文件或手动修正路径`,
    }
  }

  let nextStore = commitGraphInStore(store, state)
  nextStore = patchLocalTabs(nextStore, nodeId, oldAbs, newAbs, newTitle)
  return { ok: true, store: nextStore, title: newTitle, url: newUrl, absPath: newAbs, ...(warnings.length ? { warnings } : {}) }
}
