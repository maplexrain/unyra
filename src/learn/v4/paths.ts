/**
 * V4 落盘路径：**只按 UUID 定位，标题不参与任何路径**。
 *
 * 全部是「相对当前用户目录」的路径（与 `lib/storage` 的 userRel 同一口径），
 * 由调用方（迁移脚本 / 读盘适配层）自己拼 `users/{uid}/` 前缀。
 *
 * 与 V3 的对照：`docs/{目标标题段}/{节点标题段}.node.json` → `goals/{goalId}/nodes/{nodeId}.json`。
 * 改标题不再产生任何搬迁，改父节点位置也不产生搬迁——目录形状与拓扑彻底解耦。
 */

export const GOALS_DIR = 'goals'
export const NODES_DIR = 'nodes'
export const WORKSPACES_DIR = 'workspaces'
export const MANIFEST_FILE = 'manifest.json'
export const STATIC_DIR = 'static'
export const IMAGES_DIR = 'images'
export const FILES_DIR = 'files'
/** 旧布局常量（仅旧数据识别/migration 使用；V4 落盘不读） */
export const DOCS_DIR = 'docs'
export const WORKSPACE_DIR = 'workspace'

/** 目标级附属文件（与 manifest.json 同级）：对话 / 工作记忆 / 函数 / 工作流 / 临时变量 */
export const CHAT_FILE = 'chat.json'
export const MIND_FILE = 'mind.json'
export const METHOD_FILE = 'method.json'
export const WORKFLOW_FILE = 'workflow.json'
export const TMP_FILE = 'tmp.json'
export const STATIC_MANIFEST_FILE = 'manifest.json'

export function goalDir(goalId: string): string {
  return `${GOALS_DIR}/${goalId}`
}

export function goalManifestPath(goalId: string): string {
  return `${goalDir(goalId)}/${MANIFEST_FILE}`
}

export function goalNodesDir(goalId: string): string {
  return `${goalDir(goalId)}/${NODES_DIR}`
}

/**
 * 节点 id → 单个路径段。
 *
 * 新节点的 id 都是纯 UUID，这个函数原样返回；只对历史数据里带 `o:` 的旧大纲 id
 * 做百分号编码。不能直接把它们拼进路径：Windows 会把 `o:` 当盘符，`path.resolve`
 * 会跳出数据根，NTFS 文件名本身也不允许冒号。编码后 `o:d1` 落成 `o%3ad1.json`，
 * 读盘时再解回来，旧数据的节点 id 与 UI 语义保持不变。
 */
export function nodeFileId(nodeId: string): string {
  return nodeId.replace(/[^0-9A-Za-z_-]/g, (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, '0')}`)
}

/** `nodeFileId` 的逆运算；只还原百分号编码的单字节字符。 */
export function decodeNodeFileId(fileId: string): string {
  return fileId.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
}

export function nodeFilePath(goalId: string, nodeId: string): string {
  return `${goalNodesDir(goalId)}/${nodeFileId(nodeId)}.json`
}

export function nodeWorkspaceDir(goalId: string, nodeId: string): string {
  return `${goalDir(goalId)}/${WORKSPACES_DIR}/${nodeFileId(nodeId)}`
}

export function goalStaticDir(goalId: string): string {
  return `${goalDir(goalId)}/${STATIC_DIR}`
}

export function goalImagesDir(goalId: string): string {
  return `${goalDir(goalId)}/${IMAGES_DIR}`
}

export function goalFilesDir(goalId: string): string {
  return `${goalDir(goalId)}/${FILES_DIR}`
}

export function goalChatPath(goalId: string): string {
  return `${goalDir(goalId)}/${CHAT_FILE}`
}

export function goalMindPath(goalId: string): string {
  return `${goalDir(goalId)}/${MIND_FILE}`
}

export function goalMethodPath(goalId: string): string {
  return `${goalDir(goalId)}/${METHOD_FILE}`
}

export function goalWorkflowPath(goalId: string): string {
  return `${goalDir(goalId)}/${WORKFLOW_FILE}`
}

export function goalTmpPath(goalId: string): string {
  return `${goalDir(goalId)}/${TMP_FILE}`
}

/** 静态资源清单：`goals/{goalId}/static/manifest.json` */
export function goalStaticManifestPath(goalId: string): string {
  return `${goalStaticDir(goalId)}/${STATIC_MANIFEST_FILE}`
}

/** 节点 id 的形状校验：纯 UUID v4 形态（老数据里带 `o:` 前缀的一律视为需要换新 id） */
export function isBareId(id: string): boolean {
  return /^[0-9a-zA-Z-]+$/.test(id) && !id.includes(':')
}

