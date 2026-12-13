/*
 * 真实文件的类型图标：页签栏、资源管理器、项目卡目录树共用这一份。
 *
 * 常规代码 / 图片 / 音视频 / 压缩包交给 `@react-symbols/icons` 的扩展名表；
 * 它没有 Office 文档、电子书、演示文稿这些条目，这里通过 `editFileExtensionData`
 * 补上自有字形（见 fileTypeGlyphs / fileIconData）。同一个文件在三处长得一样，
 * 用户不用重新认。
 *
 * `data-file-kind` 是给测试和无障碍调试用的稳定分类，不改变图标的渲染。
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
