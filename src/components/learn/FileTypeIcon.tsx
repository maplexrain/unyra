/*
 * Type icons for real files: shared by the tab bar, resource explorer, and project-card tree.
 *
 * Regular code / images / audio-video / archives are covered by the `@react-symbols/icons`
 * extension table; it has no entries for Office docs, ebooks, or presentations, so this file
 * adds our own glyphs via `editFileExtensionData` (see fileTypeGlyphs / fileIconData). The
 * same file looks identical in all three places, so users do not have to re-learn it.
 *
 * `data-file-kind` is a stable classification for tests and accessibility debugging; it does
 * not change how the icon renders.
 */
import { memo } from 'react'
import { FileIcon } from '@react-symbols/icons/utils'
import { customExtensionIcons, fileIconKind, type FileIconKind } from './fileIconData'
import { ClassroomFileGlyph, ExamFileGlyph, SuperdocFileGlyph } from './fileTypeGlyphs'

const specialGlyphs: Partial<Record<FileIconKind, typeof ExamFileGlyph>> = {
  exam: ExamFileGlyph,
  classroom: ClassroomFileGlyph,
  superdoc: SuperdocFileGlyph,
}

export const FileTypeIcon = memo(function FileTypeIcon({
  name,
  size = 16,
  title,
}: {
  name: string
  size?: number
  title?: string
}) {
  const kind = fileIconKind(name)
  const Special = specialGlyphs[kind]
  return (
    <span
      aria-hidden="true"
      data-file-kind={kind}
      title={title}
      className="flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      {Special ? (
        <Special width={size} height={size} className="shrink-0" />
      ) : (
        <FileIcon
          fileName={name}
          autoAssign={true}
          editFileExtensionData={customExtensionIcons}
          width={size}
          height={size}
          className="shrink-0"
        />
      )}
    </span>
  )
})
