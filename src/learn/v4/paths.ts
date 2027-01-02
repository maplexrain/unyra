/**
 * V4 on-disk paths: **located by UUID only; the title never enters any path**.
 *
 * All paths are "relative to the current user directory" (same line as `lib/storage`'s
 * userRel); the caller (migration script / read adapter) prepends the `users/{uid}/`
 * prefix itself.
 *
 * Compared with V3: `docs/{goal title segment}/{node title segment}.node.json` →
 * `goals/{goalId}/nodes/{nodeId}.json`. Renaming a title no longer causes any move, nor
 * does moving the parent node — directory shape and topology are fully decoupled.
 */

export const GOALS_DIR = 'goals'
export const AGENTS_DIR = 'agents'
export const NODES_DIR = 'nodes'
export const MANIFEST_FILE = 'manifest.json'
export const STATIC_DIR = 'static'
export const IMAGES_DIR = 'images'
export const FILES_DIR = 'files'
/** Legacy layout constants (legacy data recognition / migration only; V4 persistence does not read them) */
export const DOCS_DIR = 'docs'
export const WORKSPACE_DIR = 'workspace'
export const WORKSPACES_DIR = 'workspaces'

/** Goal-level sidecar files (alongside manifest.json): conversation / working memory / functions / workflows / data relay */
export const CHAT_FILE = 'chat.json'
export const MIND_FILE = 'mind.json'
export const METHOD_FILE = 'method.json'
export const WORKFLOW_FILE = 'workflow.json'
/** 数据中转站（目标级共享）；旧版为 tmp.json，已不再读取 */
export const RELAY_FILE = 'relay.json'
/** Goal-level question bank: `goals/{goalId}/question-bank.json` */
export const QUESTION_BANK_FILE = 'question-bank.json'
export const STATIC_MANIFEST_FILE = 'manifest.json'
/** Sidecar for conversations without a goal binding (unassociated direct + goal-less group chats), under the owning agent's directory */
export const AGENT_CHAT_FILE = CHAT_FILE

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
 * Node id → a single path segment.
 *
 * New node ids are pure UUIDs and this function returns them as-is; only legacy outline
 * ids carrying `o:` in historical data are percent-encoded. They cannot be glued into the
 * path directly: Windows treats `o:` as a drive letter, `path.resolve` would jump out of
 * the data root, and NTFS file names disallow colons anyway. After encoding, `o:d1`
 * becomes `o%3ad1.json`, decoded back on read; legacy data node ids and UI semantics
 * stay unchanged.
 */
export function nodeFileId(nodeId: string): string {
  return nodeId.replace(/[^0-9A-Za-z_-]/g, (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, '0')}`)
}

/** Inverse of `nodeFileId`; decodes only percent-encoded single-byte characters. */
export function decodeNodeFileId(fileId: string): string {
  return fileId.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
}

export function nodeFilePath(goalId: string, nodeId: string): string {
  return `${goalNodesDir(goalId)}/${nodeFileId(nodeId)}.json`
}

/** Inverse of `nodeFilePath`: parse a user-relative node record path back into goal + node id. */
export function parseNodeFilePath(rel: string): { goalId: string; nodeId: string } | null {
  const p = rel.trim().replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '')
  const m = p.match(/^goals\/([^/]+)\/nodes\/([^/]+)\.json$/i)
  if (!m) return null
  return { goalId: m[1], nodeId: decodeNodeFileId(m[2]) }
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

/** 无目标会话：`agents/{agentId}/chat.json` */
export function agentChatPath(agentId: string): string {
  return `${AGENTS_DIR}/${agentId}/${AGENT_CHAT_FILE}`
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

/** 数据中转站：`goals/{goalId}/relay.json` */
export function goalRelayPath(goalId: string): string {
  return `${goalDir(goalId)}/${RELAY_FILE}`
}

/** Question bank: `goals/{goalId}/question-bank.json` */
export function goalQuestionBankPath(goalId: string): string {
  return `${goalDir(goalId)}/${QUESTION_BANK_FILE}`
}

/** Static resource manifest: `goals/{goalId}/static/manifest.json` */
export function goalStaticManifestPath(goalId: string): string {
  return `${goalStaticDir(goalId)}/${STATIC_MANIFEST_FILE}`
}

/** Node id shape check: pure UUID v4 form (legacy ids with the `o:` prefix are all treated as needing a new id) */
export function isBareId(id: string): boolean {
  return /^[0-9a-zA-Z-]+$/.test(id) && !id.includes(':')
}

