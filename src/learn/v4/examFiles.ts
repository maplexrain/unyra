/**
 * Persistence and naming for exam paper files.
 *
 * An exam paper is not JSON inside a node, but a real file at
 * `goals/{goalId}/files/*.exam.xml`; the node stores only the URL, a lightweight summary
 * (viewerMeta), and answer cache (data.exam.attempts). This file centralizes "filename →
 * @files URL → real write to disk → manifest registration", so the canvas, paper-making
 * tool, and migration do not each write their own version.
 */

import type { LearnStore } from '../types'
import type { NodeRecord } from './types'
import type { ExamPaper } from '../exam/xml'
import { EXAM_XML_EXT, OPEN_EXAM_XML_EXT, serializeExamXml } from '../exam/xml'
import {
  arrayBufferToDataUrl,
  computeSha256,
  goalFilesDir,
  manifestIso,
  readGoalFilesManifest,
  writeGoalFilesManifest,
  type FileManifestEntry,
} from './fileOps'
import { writeUserBinary } from '../../lib/storage'

export function safeExamStem(raw: string): string {
  const noExt = raw.trim().replace(/(?:\.open)?\.exam\.xml$/i, '')
  const cleaned = noExt
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/g, '')
    .trim()
  return (cleaned || 'Untitled exam').slice(0, 72)
}

/** Filename for paper-making / migration: title + short random tail, so two papers with the same title do not overwrite each other. */
export function newExamFileName(
  title: string,
  seed = Math.random().toString(36).slice(2, 8),
  ext = EXAM_XML_EXT,
): string {
  return `${safeExamStem(title)}-${seed}${ext}`
}

export function examFileUrl(fileName: string): string {
  return `@files/${fileName}`
}

/** Take the basename from a `@files/…` URL; return null if it is not in the goal's files area (workspace / external files are untouched). */
export function examFileNameOfUrl(url: string): string | null {
  if (!/^@files\//i.test(url)) return null
  const base = url.replace(/^@files\//i, '').split(/[\\/]/).pop() ?? ''
  return base && /\.exam\.xml$/i.test(base) ? base : null
}

/**
 * Write the paper to the real file pointed to by the node URL, and register the manifest.
 *
 * On failure, only log: the node has already appeared on the canvas, and the next paper
 * edit / migration can rewrite it; a single disk hiccup must not roll back the whole
 * paper-making.
 */
export async function writeExamFile(
  store: LearnStore,
  node: NodeRecord<'file'>,
  paper: ExamPaper,
): Promise<boolean> {
  const fileName = examFileNameOfUrl(node.data.url)
  const dir = goalFilesDir(store, node.goalId)
  if (!fileName || !dir) {
    console.warn('[exam] Exam paper path is outside the target files area; skipping disk write:', node.data.url)
    return false
  }

  const content = serializeExamXml(paper)
  const bytes = new TextEncoder().encode(content)
  const dataUrl = arrayBufferToDataUrl(bytes, 'application/xml')
  const ok = await writeUserBinary(`${dir}/${fileName}`, dataUrl)
  if (!ok) {
    console.warn('[exam] Failed to write exam paper:', `${dir}/${fileName}`)
    return false
  }

  const manifest = await readGoalFilesManifest(store, node.goalId)
  const hash = await computeSha256(bytes)
  const createdAt = Date.now()
  const entry: FileManifestEntry = {
    hash,
    fileName,
    originalName: fileName,
    size: bytes.byteLength,
    createdAt,
    createdAtISO: manifestIso(createdAt),
  }
  const files = manifest.files.some((f) => f.fileName.toLowerCase() === fileName.toLowerCase())
    ? manifest.files.map((f) => (f.fileName.toLowerCase() === fileName.toLowerCase() ? entry : f))
    : [...manifest.files, entry]
  await writeGoalFilesManifest(store, node.goalId, { version: 1, files })
  return true
}

/** Create a new exam file (works whether the file is written first and the node created after, or vice versa). */
export async function createExamFile(
  store: LearnStore,
  goalId: string,
  title: string,
  paper: ExamPaper,
): Promise<{ fileName: string; url: string } | { error: string }> {
  const dir = goalFilesDir(store, goalId)
  if (!dir) return { error: 'Target directory does not exist' }
  const fileName = newExamFileName(
    title,
    undefined,
    paper.examKind === 'openbook' ? OPEN_EXAM_XML_EXT : EXAM_XML_EXT,
  )
  const content = serializeExamXml(paper)
  const bytes = new TextEncoder().encode(content)
  const ok = await writeUserBinary(`${dir}/${fileName}`, arrayBufferToDataUrl(bytes, 'application/xml'))
  if (!ok) return { error: 'Failed to write the exam paper file' }

  const manifest = await readGoalFilesManifest(store, goalId)
  const createdAt = Date.now()
  const entry: FileManifestEntry = {
    hash: await computeSha256(bytes),
    fileName,
    originalName: fileName,
    size: bytes.byteLength,
    createdAt,
    createdAtISO: manifestIso(createdAt),
  }
  const written = await writeGoalFilesManifest(store, goalId, {
    version: 1,
    files: [...manifest.files, entry],
  })
  if (!written) return { error: 'Failed to update the file manifest' }
  return { fileName, url: examFileUrl(fileName) }
}
