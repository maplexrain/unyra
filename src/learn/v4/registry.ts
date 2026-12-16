/**
 * Type registry: the single registration place for the 9 node kinds (including group, which is
 * visual grouping only).
 *
 * V4's goal is 'add one kind = add one file + this line': topology, validation, agent docs, and
 * canvas all follow `spec`, with no `switch` scattered across service / doc / derive. If a second
 * place ever needs changing, that contract was designed wrong; fix the contract before adding a
 * kind.
 */

import type { NodeKind, NodeKindSpec } from './types'
import { docKind } from './kinds/doc'
import { superdocKind } from './kinds/superdoc'
import { examKindSpec } from './kinds/exam'
import { videoKind } from './kinds/video'
import { directoryKind } from './kinds/directory'
import { fileKindSpec } from './kinds/file'
import { webKindSpec } from './kinds/web'
import { classroomKind } from './kinds/classroom'
import { groupKind } from './kinds/group'

/** kind -> spec, keeping each kind's own generics (`getKindSpec('doc')` yields doc's data type directly) */
type Registry = { [K in NodeKind]: NodeKindSpec<K> }

export const NODE_KIND_REGISTRY: Registry = {
  doc: docKind,
  superdoc: superdocKind,
  exam: examKindSpec,
  video: videoKind,
  directory: directoryKind,
  file: fileKindSpec,
  web: webKindSpec,
  classroom: classroomKind,
  group: groupKind,
}

export const ALL_NODE_KINDS: readonly NodeKind[] = [
  'doc',
  'superdoc',
  'exam',
  'video',
  'directory',
  'file',
  'web',
  'classroom',
  'group',
]

export function getKindSpec<K extends NodeKind>(kind: K): NodeKindSpec<K> {
  return NODE_KIND_REGISTRY[kind]
}

/** Display name (shared by canvas, list, and prompt) */
export function kindLabel(kind: NodeKind): string {
  return NODE_KIND_REGISTRY[kind].label
}
