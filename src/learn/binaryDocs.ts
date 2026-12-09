/**
 * 二进制文档（目前是 DOCX）的脏标记与保存桥。
 *
 * 为什么需要它：文本文件有 `drafts` 暂存区，关页签时 useDocSaveFlow 能据此拦住
 * 「还没保存」。DOCX 的编辑状态在 @docx-editor.dev 的实例里，没法塞进 string 暂存区；
 * 这里用一个模块级小表把「页签 id → 是否脏 + 怎么保存」交给关闭流程，
 * 让 DOCX 也能走同一套「保存并关 / 放弃改动 / 取消」的确认。
 *
 * 这张表只在渲染层内存里，不落盘：未保存的 DOCX 改动本来就不能跨重启恢复，
 * 落盘反而会造出「看起来保存了」的假象。
 */
type SaveHandler = () => Promise<boolean>

const handlers = new Map<string, SaveHandler>()
const dirty = new Set<string>()
const listeners = new Set<() => void>()
let version = 0
let snapshot: string[] = []

function emit(): void {
  version += 1
  snapshot = [...dirty]
  for (const listener of listeners) listener()
}

export function subscribeBinaryDirty(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** useSyncExternalStore 的快照：必须返回稳定引用，不能每次调用现拼数组 */
export function binaryDirtySnapshot(): string[] {
  return snapshot
}

export function binaryDirtyVersion(): number {
  return version
}

export function listDirtyBinaryTabs(): string[] {
  return [...dirty]
}

/** DOCX 编辑器挂载时登记自己的保存函数；页签关闭 / 组件卸载时注销 */
export function registerBinaryDoc(tabId: string, save: SaveHandler): void {
  handlers.set(tabId, save)
}

export function unregisterBinaryDoc(tabId: string): void {
  handlers.delete(tabId)
  if (dirty.delete(tabId)) emit()
}

export function markBinaryDocDirty(tabId: string, isDirty: boolean): void {
  if (isDirty) {
    if (dirty.has(tabId)) return
    dirty.add(tabId)
  } else if (!dirty.delete(tabId)) {
    return
  }
  emit()
}

export function isBinaryDocDirty(tabId: string): boolean {
  return dirty.has(tabId)
}

/** 关闭流程里「保存并关」用：没有登记保存函数就视为失败，不能默默丢掉改动 */
export async function saveBinaryDoc(tabId: string): Promise<boolean> {
  const save = handlers.get(tabId)
  if (!save) return false
  try {
    return await save()
  } catch {
    return false
  }
}
