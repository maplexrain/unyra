/**
 * 类型注册表：11 种节点的唯一登记处（含只做视觉归纳的 group）。
 *
 * V4 的目标是「加一种类型 = 加一个文件 + 这一行」——拓扑、校验、agent 文档、画布
 * 全部跟着 `spec` 走，不再有散在 service / doc / derive 里的 `switch`。
 * 万一还有第二处要改，那说明这条契约没设计对，先改契约再加类型。
 */

import type { NodeKind, NodeKindSpec } from './types'
import { docKind } from './kinds/doc'
import { outlineKind } from './kinds/outline'
import { noteKind } from './kinds/note'
import { superdocKind } from './kinds/superdoc'
import { examKindSpec } from './kinds/exam'
import { videoKind } from './kinds/video'
import { projectKind } from './kinds/project'
import { fileKindSpec } from './kinds/file'
import { webKindSpec } from './kinds/web'
import { classroomKind } from './kinds/classroom'
import { groupKind } from './kinds/group'

/** 类型 → spec，保持每个类型自己的泛型（`getKindSpec('doc')` 直接拿到 doc 的 data 类型） */
type Registry = { [K in NodeKind]: NodeKindSpec<K> }

export const NODE_KIND_REGISTRY: Registry = {
  doc: docKind,
  outline: outlineKind,
  note: noteKind,
  superdoc: superdocKind,
  exam: examKindSpec,
  video: videoKind,
  project: projectKind,
  file: fileKindSpec,
  web: webKindSpec,
  classroom: classroomKind,
  group: groupKind,
}

export const ALL_NODE_KINDS: readonly NodeKind[] = [
  'doc',
  'outline',
  'note',
  'superdoc',
  'exam',
  'video',
  'project',
  'file',
  'web',
  'classroom',
  'group',
]

export function getKindSpec<K extends NodeKind>(kind: K): NodeKindSpec<K> {
  return NODE_KIND_REGISTRY[kind]
}

/** 显示名（画布、列表、提示词共用一份） */
export function kindLabel(kind: NodeKind): string {
  return NODE_KIND_REGISTRY[kind].label
}
