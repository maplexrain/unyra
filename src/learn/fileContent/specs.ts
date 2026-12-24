/**
 * File-content generation spec library (the agent's knowledge base).
 *
 * File nodes on the canvas only reference real files; the 'generate content' button dispatches
 * the generic `file-content` skill to the corresponding agent. Work reads the matching
 * content-generation skill reference for the target type, then writes back to the **same file**.
 *
 * Only four kinds of **agent-generated files with a dedicated viewer** are registered:
 * superdoc (.sdoc.html), classroom (.lesson.xml), exam (.exam.xml), open-book exam
 * (.open.exam.xml). Plain Markdown / text /
 * TeX / Word / ordinary HTML are not registered — they are the user's raw materials or casual
 * files, with no 'generate from template' contract; the canvas shows no generate button for them
 * (see fileContentSpecIdOfNode).
 *
 * Layered basis:
 * - `listFileContentSpecs()` returns the summary only (id / name / extension / one-liner) for UI;
 * - `getFileContentSpec(id)` exposes the full schema / guide / example for the settings UI;
 * - agents read the same material from the built-in `content-generation` skill references on demand.
 *
 * The content itself now lives in the built-in `content-generation` skill under `@unyra`:
 * `@unyra/skills/content-generation/references/<spec>.md`; this module only exposes the
 * catalog and helpers. The validator still runs through `fileContent/validators.ts`.
 */

import type { FileData } from '../v4/model'
import type { NodeRecord } from '../v4/types'
import type { AgentProfileId } from '../../agent/agentProfile'
import {
  BUILTIN_CONTENT_SPEC_IDS,
  builtinContentSpec,
  type FileContentSpecId,
} from './specSource'

export type { FileContentSpecId }

export interface FileContentSpecSummary {
  id: FileContentSpecId
  label: string
  extensions: string[]
  summary: string
  /** Suggested owning role; visible in the role-layer list too, to avoid dispatching to the wrong person in groups */
  agent?: AgentProfileId
}

export interface FileContentSpec extends FileContentSpecSummary {
  /** Structural skeleton of the file (tag and field conventions for HTML / XML) */
  schema: string
  /** This file type's own conventions and boundaries; the generic read-spec / write-back / self-check flow lives in the file-content workflow todoList and work execution base */
  guide: string
  /** A minimal sample that can be copied verbatim */
  example: string
  /** Post-write checks embedded in the files.write / files.edit validation receipt */
  validator: string
}

export const FILE_CONTENT_SPEC_IDS: FileContentSpecId[] = [...BUILTIN_CONTENT_SPEC_IDS]

/**
 * Which role owns content generation (which then dispatches work). Classroom / superdoc go to the
 * designer, exams to the examiner. The group channel names the receiver from this table instead
 * of guessing from the current tab.
 */
const SPEC_AGENT: Record<FileContentSpecId, AgentProfileId> = {
  superdoc: 'designer',
  classroom: 'designer',
  exam: 'examiner',
  openbook: 'examiner',
}

export function fileContentAgentOf(id: FileContentSpecId): AgentProfileId {
  return builtinContentSpec(id).agent ?? SPEC_AGENT[id]
}

export function listFileContentSpecs(): FileContentSpecSummary[] {
  return FILE_CONTENT_SPEC_IDS.map((id) => {
    const spec = builtinContentSpec(id)
    return {
      id: spec.id,
      label: spec.label,
      extensions: spec.extensions,
      summary: spec.summary,
      agent: fileContentAgentOf(id),
    }
  })
}

export function getFileContentSpec(id: string): FileContentSpec | null {
  const key = id.trim().toLowerCase() as FileContentSpecId
  if (!BUILTIN_CONTENT_SPEC_IDS.includes(key)) return null
  const spec = builtinContentSpec(key)
  return { ...spec, agent: fileContentAgentOf(key) }
}

/**
 * Content generation command: a short command carrying locator params only.
 * The processing steps 'read spec → read source document → write back to the same file → call
 * validator → update summary / title → re-read node' live in the work execution base and are not
 * repeated per group message; format contracts live in the built-in content-generation skill references.
 * `doc=` is the source teaching document (nearest real doc ancestor); classroom / superdoc create
 * from it rather than the work guessing.
 */
export function fileContentTaskText(
  specId: FileContentSpecId,
  nodeId: string,
  url: string,
  sourceDocId?: string,
): string {
  const doc = sourceDocId?.trim()
  return `[Content generation] spec=${specId} node=${nodeId} url=${url}${doc ? ` doc=${doc}` : ''}`
}

function normalizedExtOf(raw: string): string {
  const path = raw.split('?')[0].split('#')[0].replace(/\\/g, '/')
  const base = path.split('/').pop() ?? path
  const m = base.match(/(\.(?:open\.)?exam\.xml|\.lesson\.xml|\.sdoc\.html|\.[^.]+)$/i)
  return m ? m[1].toLowerCase() : ''
}

/**
 * File node → content generation spec id.
 *
 * Prefer viewer (the type the viewer itself recognizes is most reliable), then extension.
 * `.sdoc.html` and `.html` are different things: the former is a superdoc, the latter an ordinary
 * webpage — ordinary webpages are not in the registry, so a plain .html gets no spec and the
 * canvas shows no generate button for it.
 */
export function fileContentSpecIdOfNode(node: NodeRecord<'file'>): FileContentSpecId | null {
  return fileContentSpecIdOfData(node.data, node.title)
}

export function fileContentSpecIdOfData(data: FileData, title = ''): FileContentSpecId | null {
  if (data.fileKind === 'web' || /^https?:/i.test(data.url ?? '')) return null
  const ext = normalizedExtOf(data.url || title)
  const openBook =
    ext === '.open.exam.xml' ||
    data.exam?.examKind === 'openbook' ||
    data.viewerMeta?.examKind === 'openbook'
  if (openBook) return 'openbook'
  if (data.viewer === 'exam') return 'exam'
  if (data.viewer === 'superdoc') return 'superdoc'
  if (data.viewer === 'classroom') return 'classroom'
  if (ext === '.exam.xml') return 'exam'
  if (ext === '.lesson.xml') return 'classroom'
  if (ext === '.sdoc.html') return 'superdoc'
  return null
}

/**
 * 'Skeleton only, no content' check. Files that cannot be determined are treated as non-empty, to
 * avoid attaching a generate button that would overwrite an already-contentful file.
 */
export function isFileContentEmpty(node: NodeRecord<'file'>): boolean {
  const data = node.data
  const kind = fileContentSpecIdOfNode(node)
  if (kind === 'exam' || kind === 'openbook') {
    return (data.exam?.questions.length ?? data.viewerMeta?.questions ?? 0) === 0
  }
  if (kind === 'superdoc') return data.viewerMeta?.chars === 0
  if (kind === 'classroom') return data.viewerMeta?.scenes === 0
  return data.contentEmpty === true
}