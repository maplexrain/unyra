/**
 * 大纲 uuid 的拼法（V3 兼容层）：附身大纲与宿主文档一对一，固定为 `o:{文档id}`。
 *
 * V4 的大纲是独立节点、id 是纯 UUID；这条拼法只在 Phase 3B 之前用来和
 * 旧 `LearnStore` / 旧坐标表 / 旧树边对齐，Phase 3B 切盘后整份删除。
 */

export const outlineUuid = (docId: string): string => 'o:' + docId

export const docIdOfOutlineUuid = (uuid: string): string | null =>
  uuid.startsWith('o:') && uuid.length > 2 ? uuid.slice(2) : null
