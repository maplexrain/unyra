/**
 * Card content rows and wheel-isolation containers for the structure canvas:
 * - WheelStop: an isolation container whose wheel events do not bubble to the canvas camera
 *   (shared by project-card directory trees and popup menus);
 * - VideoCardRow: second row of a video card (video-id input / confirmed title row);
 * - FileCardRow: second row of a file card (responsive address input + local file upload button).
 * Reused by CanvasCards and CanvasMenu; separate from card header / goal-item rendering (CanvasCards).
 */

import { memo, useEffect, useRef, useState } from 'react'
import type { CSSProperties, HTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Copy, FolderOpen, Lock, Plus, Sparkles } from 'lucide-react'
import type { FileNodeKind, LearnStore } from '../../../learn/types'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { createGoalFile, createGoalTextFile, uploadGoalFileWithHash } from '../../../learn/v4/fileOps'
import { EMPTY_DOCX_BASE64 } from '../../../learn/v4/emptyDocx'
import { emptySuperdocHtml } from '../../../learn/superdocFile'
import { emptyLessonXml } from '../../../learn/classroom/xml'
import { emptyExamXml } from '../../../learn/exam/xml'
import { canonicalFileUrl, fileNameFromPath, resolveFileUrlRef } from '../../../learn/pathAliases'
import { userAbsPath } from '../../../lib/storage'
import { native } from '../../../lib/native'
import { FileTypeIcon } from '../FileTypeIcon'
import { t } from '../../../i18n'
import type { ChannelResult } from './canvasTypes'
import type { CardView } from './structureView'

/**
 * Wheel isolation container: content scrolls itself, and wheel events do **not bubble** to the
 * canvas (the canvas's wheel listener is a native bubbling listener on the container, which
 * React synthetic stopPropagation cannot block — React 17+ attaches the delegation at an outer
 * root, so the event reaches the canvas container first). Used by the project-card tree and popup menus.
 */
export function WheelStop({ className, style, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const stop = (e: WheelEvent) => e.stopPropagation()
    el.addEventListener('wheel', stop)
    return () => el.removeEventListener('wheel', stop)
  }, [])
  return (
    <div ref={ref} className={className} style={style} {...rest}>
      {children}
    </div>
  )
}

/**
 * File-node content row in the node universe: the second row of the two-row layout.
 * A responsive address input (auto-detects local/web, no submit button) with a local-file picker
 * button on the inner right. Uploads go through goals/{goalId}/files/ and register with SHA-256
 * dedup; if the title was not named manually, the file name fills in automatically.
 */

export const VideoCardRow = memo(function VideoCardRow({
  card,
  store,
  goalId: _goalId,
  onUpdateVideoNode,
}: {
  card: CardView
  store: LearnStore
  goalId: string
  onUpdateVideoNode?: (nodeUuid: string, patch: { input?: string; title?: string; titleCustomized?: boolean }) => ChannelResult
}) {
  const vNode = getNodeOfKind(store, card.uuid, 'video')
  const isConfirmed = !!vNode?.data.confirmed
  const [val, setVal] = useState(vNode?.data.input ?? '')
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    setVal(vNode?.data.input ?? '')
  }, [vNode?.data.input])

  const commitInput = (next: string) => {
    if (isConfirmed) return
    onUpdateVideoNode?.(card.uuid, { input: next.trim() })
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isConfirmed) return
    const next = e.target.value
    setVal(next)
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      commitInput(next)
    }, 280)
  }

  const handleBlur = () => {
    if (isConfirmed) return
    if (timerRef.current) clearTimeout(timerRef.current)
    commitInput(val)
  }

  if (isConfirmed) {
    return (
      <div className="flex items-center justify-between gap-1.5 px-3 pb-2 select-none">
        <span
          title={card.subtitle || val}
          className="min-w-0 flex-1 truncate text-[11px] text-pink-600/80 dark:text-pink-300/80"
        >
          {card.subtitle || val}
        </span>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-1.5 px-3 pb-2 select-none">
      <div className="relative flex flex-1 items-center min-w-0">
        <input
          type="text"
          value={val}
          onChange={handleChange}
          onBlur={handleBlur}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          placeholder={t('Enter a video URL or BV id...')}
          title={val || t('Enter a video URL or BV id...')}
          className="w-full rounded border px-2 py-1 text-[11px] outline-none transition border-line/70 bg-card text-ink placeholder:text-ink-faint focus:border-pink-500/50 focus:ring-1 focus:ring-pink-500/20"
        />
      </div>
    </div>
  )
})

type PathCheck = 'unknown' | 'checking' | 'valid' | 'invalid'

/** File-node relative path → dynamically resolved on-disk absolute path; returns null for web / absolute / unresolved */
export function absoluteLocalPathOf(url: string, goalId: string, _nodeId?: string): string | null {
  const ref = resolveFileUrlRef(url, { goalId })
  if (!ref || ref.kind === 'absolute') return null
  return userAbsPath(ref.path)
}

/**
 * The absolute-path row **below** a file card. Hung outside the card (same drawing approach as
 * annotations): it does not raise the card, and layout, selection and edge anchors are unaffected.
 */
export function FilePathBar({
  path,
  style,
  dimmed,
  onToast,
}: {
  path: string
  style: CSSProperties
  dimmed?: boolean
  onToast?: (msg: string) => void
}) {
  const copy = (e: React.MouseEvent) => {
    e.stopPropagation()
    void navigator.clipboard
      .writeText(path)
      .then(() => onToast?.(t('Absolute path copied')))
      .catch(() => onToast?.(t('Copy failed: the clipboard is unavailable')))
  }
  return (
    <div
      className={`topo-file-path absolute ${dimmed ? 'is-dimmed' : ''}`}
      style={style}
      title={path}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <span className="min-w-0 flex-1 truncate">{path}</span>
      <button
        type="button"
        onClick={copy}
        onPointerDown={(e) => e.stopPropagation()}
        title={t('Copy absolute path')}
        aria-label={t('Copy absolute path')}
        className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-ink-faint transition hover:bg-line/70 hover:text-seal"
      >
        <Copy size={10} />
      </button>
    </div>
  )
}

export const FileCardRow = memo(function FileCardRow({
  card,
  store,
  goalId,
  onBindFile,
  onGenerateContent,
  onToast,
}: {
  card: CardView
  store: LearnStore
  goalId: string
  onBindFile?: (
    nodeUuid: string,
    patch: { fileKind?: FileNodeKind; url?: string; title?: string; titleCustomized?: boolean; pathBound?: boolean; manualPath?: boolean; contentEmpty?: boolean; viewerMeta?: Record<string, number> },
  ) => unknown
  onGenerateContent?: (nodeUuid: string) => void
  onToast?: (msg: string) => void
}) {
  const fileEntity = getNodeOfKind(store, card.uuid, 'file')
  const storedUrl = canonicalFileUrl(fileEntity?.data.url ?? '')
  const [urlVal, setUrlVal] = useState(storedUrl)
  const timerRef = useRef<number | null>(null)
  const [pathCheck, setPathCheck] = useState<PathCheck>('unknown')
  /** Blank file card: create menu / pick from disk */
  const [createOpen, setCreateOpen] = useState(false)
  const [customName, setCustomName] = useState('')
  const [creating, setCreating] = useState(false)
  /** Menu is hung on body: cards / edges each sit in their own stacking context; inside the card it would be covered by later nodes */
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null)
  const createBtnRef = useRef<HTMLButtonElement | null>(null)
  /** Anchor of the 'create file' menu: clicking anywhere outside closes it, no first-button click required */
  const createMenuRef = useRef<HTMLDivElement | null>(null)

  const openCreateMenu = () => {
    const rect = createBtnRef.current?.getBoundingClientRect()
    if (rect) {
      /* 232 width + 8 margin; if it does not fit on the right, shift left; if it does not fit at the bottom, flip above the button */
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 240))
      const estimated = 300
      const top = rect.bottom + 4 + estimated > window.innerHeight
        ? Math.max(8, rect.top - estimated - 4)
        : rect.bottom + 4
      setMenuPos({ left, top })
    }
    if (!createOpen) setCustomName(`${defaultStem()}${preferredExt()}`)
    setCreateOpen((v) => !v)
  }

  useEffect(() => {
    if (!createOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const root = createMenuRef.current
      if (root && e.target instanceof Node && root.contains(e.target)) return
      if (createBtnRef.current && e.target instanceof Node && createBtnRef.current.contains(e.target)) return
      setCreateOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCreateOpen(false)
    }
    // Capture phase: the card's own pointerdown calls stopPropagation, so the bubble phase never receives it.
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [createOpen])

  useEffect(() => {
    setUrlVal(storedUrl)
  }, [storedUrl])

  const isWeb =
    fileEntity?.data.fileKind === 'web' ||
    /^(https?:\/\/|\/\/)/i.test(urlVal.trim()) ||
    urlVal.includes('://')
  const manualPath = fileEntity?.data.manualPath === true
  // Legacy data has no pathBound: with a url it counts as bound (compat); new manual cards are explicitly false
  const bound = fileEntity?.data.pathBound === true || (fileEntity?.data.pathBound === undefined && !!storedUrl && !manualPath)

  /* Path liveness check: bound cards reveal the input only when invalid; manual cards always show the check result */
  useEffect(() => {
    if (isWeb || !storedUrl) {
      setPathCheck(isWeb && storedUrl ? 'valid' : 'unknown')
      return
    }
    const ref = resolveFileUrlRef(storedUrl, { goalId })
    if (!ref) {
      setPathCheck('invalid')
      return
    }
    const abs = ref.kind === 'absolute' ? ref.path : userAbsPath(ref.path)
    if (!abs) {
      // Data root not ready yet: cannot tell whether it is invalid, so do not pop the input yet
      setPathCheck('unknown')
      return
    }
    let dead = false
    setPathCheck('checking')
    void native()
      .files.stat(abs)
      .then((r) => {
        if (dead) return
        setPathCheck(r.ok && r.exists !== false ? 'valid' : r.ok ? 'invalid' : 'unknown')
      })
      .catch(() => {
        if (!dead) setPathCheck('unknown')
      })
    return () => {
      dead = true
    }
  }, [storedUrl, isWeb, goalId, card.uuid])

  const commitUrl = (val: string) => {
    const raw = val.trim()
    const isWebInput = /^(https?:\/\/|\/\/)/i.test(raw) || raw.includes('://')
    const inferredKind: FileNodeKind = isWebInput ? 'web' : 'local'
    const nextUrl = isWebInput ? raw : canonicalFileUrl(raw)
    let nextTitle = fileEntity?.title ?? card.title

    // If not named manually, derive and fill the title from the URL
    if (!fileEntity?.data.titleCustomized) {
      if (inferredKind === 'local') {
        const clean = fileNameFromPath(nextUrl)
        if (clean) nextTitle = clean
      } else if (raw) {
        try {
          const u = new URL(raw.startsWith('//') ? `https:${raw}` : raw.includes('://') ? raw : `https://${raw}`)
          nextTitle = u.hostname || raw
        } catch {
          nextTitle = raw
        }
      }
    }

    onBindFile?.(card.uuid, {
      fileKind: inferredKind,
      url: nextUrl,
      ...(nextTitle !== fileEntity?.title ? { title: nextTitle } : {}),
    })
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value
    setUrlVal(next)
    const isWebInput = /^(https?:\/\/|\/\/)/i.test(next.trim()) || next.trim().includes('://')
    const inferredKind: FileNodeKind = isWebInput ? 'web' : 'local'
    // If the type switches, commit once immediately to refresh the card header's 'file' / 'web' badge
    if (inferredKind !== (fileEntity?.data.fileKind ?? 'local')) {
      if (timerRef.current) clearTimeout(timerRef.current)
      commitUrl(next)
      return
    }
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      commitUrl(next)
    }, 280)
  }

  const handleBlur = () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    commitUrl(urlVal)
  }

  const defaultStem = () => {
    const raw = (fileEntity?.title || card.title || 'New File').trim()
    return raw.replace(/(?:(?:\.open)?\.exam\.xml|\.lesson\.xml|\.md|\.markdown|\.txt|\.tex|\.docx|\.html?)$/i, '').trim() || 'New File'
  }

  /** Default extension for an empty file card: follows viewer / existing title; plain files stay .md */
  const preferredExt = (): string => {
    const viewer = fileEntity?.data.viewer
    const raw = (fileEntity?.title || card.title || '').trim()
    if (viewer === 'superdoc') return '.html'
    if (viewer === 'classroom') return '.lesson.xml'
    if (viewer === 'exam') {
      return fileEntity?.data.exam?.examKind === 'openbook' || /\.open\.exam\.xml$/i.test(raw)
        ? '.open.exam.xml'
        : '.exam.xml'
    }
    return raw.match(/\.((?:open\.)?exam\.xml|lesson\.xml|md|markdown|txt|tex|docx|html?)$/i)?.[0] ?? '.md'
  }

  const mimeOfName = (name: string): string => {
    if (/\.md$/i.test(name)) return 'text/markdown;charset=utf-8'
    if (/\.tex$/i.test(name)) return 'text/x-tex;charset=utf-8'
    if (/\.html?$/i.test(name)) return 'text/html;charset=utf-8'
    if (/\.(lesson|exam)\.xml$/i.test(name)) return 'application/xml'
    if (/\.docx$/i.test(name)) return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    return 'text/plain;charset=utf-8'
  }

  const createNamedFile = async (rawName: string) => {
    const name = rawName.trim()
    if (!name || creating) return
    setCreating(true)
    let contentIsEmpty = true
    try {
      let res: { fileName: string; url: string } | { error: string }
      if (/\.docx$/i.test(name)) {
        const bin = atob(EMPTY_DOCX_BASE64)
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        res = await createGoalFile(store, goalId, name, bytes, mimeOfName(name))
      } else {
        const openBookShell =
          fileEntity?.data.exam?.examKind === 'openbook' || /\.open\.exam\.xml$/i.test(name)
        const viewer =
          fileEntity?.data.viewer ??
          (openBookShell || /\.exam\.xml$/i.test(name)
            ? 'exam'
            : /\.lesson\.xml$/i.test(name)
              ? 'classroom'
              : undefined)
        const content =
          viewer === 'superdoc'
            ? emptySuperdocHtml(name.replace(/\.html?$/i, ''))
            : viewer === 'classroom'
              ? emptyLessonXml(name.replace(/\.lesson\.xml$/i, ''))
              : viewer === 'exam'
                ? emptyExamXml(
                    name.replace(/(?:\.open)?\.exam\.xml$/i, ''),
                    openBookShell ? 'openbook' : 'quiz',
                  )
                : ''
        contentIsEmpty = content.trim().length === 0
        res = await createGoalTextFile(store, goalId, name, content, mimeOfName(name))
      }
      if ('error' in res) {
        onToast?.(res.error)
        return
      }
      setUrlVal(res.url)
      setCreateOpen(false)
      setCustomName('')
      const boundViewer =
        fileEntity?.data.viewer ??
        (/\.exam\.xml$/i.test(res.fileName)
          ? 'exam'
          : /\.lesson\.xml$/i.test(res.fileName)
            ? 'classroom'
            : undefined)
      const r = onBindFile?.(card.uuid, {
        fileKind: 'local',
        url: res.url,
        title: res.fileName,
        titleCustomized: true,
        pathBound: true,
        manualPath: false,
        ...(boundViewer === 'superdoc'
          ? { viewerMeta: { chars: 0 } }
          : boundViewer === 'classroom'
            ? { viewerMeta: { scenes: 0 } }
            : boundViewer === 'exam'
              ? { viewerMeta: { questions: 0 } }
              : {}),
        ...(boundViewer ? {} : { contentEmpty: contentIsEmpty }),
      })
      if (r && typeof r === 'object' && 'error' in r && typeof r.error === 'string') onToast?.(r.error)
    } catch (err) {
      console.error('Failed to create file', err)
      onToast?.(t('Failed to create file'))
    } finally {
      setCreating(false)
    }
  }

  const createPreset = (ext: string) => {
    void createNamedFile(`${defaultStem()}${ext}`)
  }

  const submitCustomName = () => {
    const name = customName.trim()
    const dot = name.lastIndexOf('.')
    if (dot <= 0 || dot === name.length - 1) {
      onToast?.(t('Enter a full filename with extension, e.g. notes.md'))
      return
    }
    void createNamedFile(name)
  }

  const handlePickLocalFile = (e?: React.MouseEvent) => {
    e?.stopPropagation()
    const input = document.createElement('input')
    input.type = 'file'
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      try {
        const buffer = await file.arrayBuffer()
        const res = await uploadGoalFileWithHash(store, goalId, {
          name: file.name,
          data: buffer,
          mimeType: file.type,
        })
        if ('error' in res) {
          onToast?.(res.error)
          return
        }
        setUrlVal(res.url)
        const nextTitle = fileEntity?.data.titleCustomized ? fileEntity.title : file.name
        onBindFile?.(card.uuid, {
          fileKind: 'local',
          url: res.url,
          title: nextTitle,
        })
        if (res.isDuplicate) {
          onToast?.(t('An identical file already exists; reused to avoid duplication'))
        }
      } catch (err) {
        console.error('Failed to upload file', err)
        onToast?.(t('File upload failed'))
      }
    }
    input.click()
  }

  const handleReveal = (e: React.MouseEvent) => {
    e.stopPropagation()
    const ref = resolveFileUrlRef(storedUrl, { goalId })
    const abs = ref?.kind === 'absolute' ? ref.path : ref ? userAbsPath(ref.path) : null
    if (!abs) {
      onToast?.(t('File path not ready; cannot open containing folder yet'))
      return
    }
    void native()
      .local.reveal(abs)
      .then((r) => {
        if (!r.ok) onToast?.(r.error || t('Could not open file location'))
      })
      .catch(() => onToast?.(t('Could not open file location')))
  }

  const isBoundView = (!manualPath && bound) || (manualPath && bound)
  const showInput = !isBoundView || !storedUrl || pathCheck === 'invalid'
  const iconName = showInput ? fileNameFromPath(urlVal || 'file') : fileNameFromPath(storedUrl)
  const validUnbound = pathCheck === 'valid' && !isBoundView
  const canReveal = !showInput && !isWeb && !!fileEntity && !!storedUrl

  /* Blank file node: offer 'create file' first, do not force the user to think up a path first */
  if (!storedUrl && !bound) {
    return (
      <div className="px-3 pb-2 select-none" onPointerDown={(e) => e.stopPropagation()}>
        <div className="relative flex items-center gap-1.5">
          <button
            ref={createBtnRef}
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              openCreateMenu()
            }}
            title={t('Create file')}
            className="flex h-6 items-center gap-1 rounded-md border border-line/70 bg-card px-2 text-[11px] text-ink-soft transition hover:border-seal/45 hover:bg-seal/6 hover:text-seal"
          >
            <Plus size={11} />
            {t('Create file')}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              handlePickLocalFile()
            }}
            className="flex h-6 cursor-pointer items-center gap-1 text-[10px] text-ink-faint underline decoration-line/80 underline-offset-2 transition hover:text-seal"
          >
            {t('Choose from disk…')}
          </button>

          {createOpen && menuPos && createPortal(
            <WheelStop className="fixed z-[100]" style={{ left: menuPos.left, top: menuPos.top }}>
              <div
                ref={createMenuRef}
                className="topo-menu w-[232px] p-1.5"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
              <div className="px-2 pb-1 pt-0.5 text-[10px] font-medium tracking-wide text-ink-faint">
                {t('New')}
              </div>
              {onGenerateContent && (
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false)
                  onToast?.(t('"Content-generated file" placeholder: wiring content-based file generation next'))
                }}
                className="topo-menu-item"
              >
                <Sparkles size={12} />
                <span className="min-w-0 flex-1 truncate">{t('Content-generated file')}</span>
                <span className="text-[10px] text-ink-faint">{t('Placeholder')}</span>
              </button>
              )}
              <div className="flex items-center gap-1 px-1 pb-1">
                <input
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitCustomName()
                  }}
                  autoFocus
                  placeholder={t('Full filename with extension')}
                  className="h-6 min-w-0 flex-1 rounded border border-line/70 bg-card px-1.5 text-[11px] outline-none focus:border-seal/50"
                />
                <button
                  type="button"
                  disabled={creating}
                  onClick={submitCustomName}
                  className="h-6 shrink-0 rounded bg-seal px-2 text-[10px] font-medium text-white transition hover:bg-seal-deep disabled:opacity-50"
                >
                  {t('Create')}
                </button>
              </div>
              <div className="my-1 border-t border-line/70" />
              {[
                { ext: '.md', label: 'Markdown' },
                { ext: '.txt', label: 'TXT' },
                { ext: '.tex', label: 'TeX' },
                // 'Word document', not 'Word': the bare 'Word' key already means the vocabulary
                // knowledge kind (词), and one English key carries a single Chinese value.
                { ext: '.docx', label: 'Word document' },
              ].map((p) => (
                <button
                  key={p.ext}
                  type="button"
                  disabled={creating}
                  onClick={() => createPreset(p.ext)}
                  className="topo-menu-item"
                >
                  <FileTypeIcon name={`x${p.ext}`} size={12} />
                  <span className="min-w-0 flex-1 truncate">{t(p.label)}</span>
                  <span className="text-[10px] text-ink-faint">{p.ext}</span>
                </button>
              ))}
              <div className="my-1 border-t border-line/70" />
              <button
                type="button"
                disabled={creating}
                onClick={handlePickLocalFile}
                className="topo-menu-item text-ink-soft"
              >
                <FolderOpen size={12} />
                {t('Choose existing file from disk…')}
              </button>
              </div>
            </WheelStop>,
            document.body,
          )}
        </div>
      </div>
    )
  }

  if (!showInput) {
    return (
      <div className="px-3 pb-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileTypeIcon name={iconName} size={14} />
          <span title={storedUrl} className="min-w-0 flex-1 truncate text-[11px] text-ink-soft">
            {storedUrl}
          </span>
          {card.file?.empty && card.file.spec && onGenerateContent && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onGenerateContent(card.uuid)
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('Ask the agent to look up this file format and generate content')}
              className="flex h-5 shrink-0 cursor-pointer items-center gap-0.5 rounded border border-seal/40 bg-seal/8 px-1.5 text-[10px] text-seal transition hover:bg-seal/15"
            >
              <Sparkles size={9} />
              {t('Generate content')}
            </button>
          )}
          {canReveal && (
            <button
              type="button"
              onClick={handleReveal}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('Open in system file manager')}
              aria-label={t('Open in system file manager')}
              className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-faint transition hover:bg-line/70 hover:text-seal"
            >
              <FolderOpen size={11} />
            </button>
          )}
          <Lock
            size={10}
            className="shrink-0 text-ink-faint/50"
            aria-label={t('Path is bound: it can only be changed when invalid')}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="px-2.5 pb-2">
      <div className="relative flex items-center">
        <span className="pointer-events-none absolute left-2 top-1/2 z-10 -translate-y-1/2 opacity-80">
          <FileTypeIcon name={iconName} size={12} />
        </span>
        <input
          type="text"
          value={urlVal}
          onChange={handleChange}
          onBlur={handleBlur}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleBlur()
          }}
          placeholder={t('Enter an @files/… path or a URL…')}
          title={
            pathCheck === 'invalid'
              ? t('The file at this path is gone: choose or edit the path, then click the title to open')
              : validUnbound
                ? t('Path is valid; click the node title once to open and finish linking')
                : urlVal || t('Enter an @files/… path or http(s) URL…')
          }
          className={`w-full rounded-md border py-1 pl-7 pr-7 text-[11px] text-ink placeholder:text-ink-faint/45 transition focus:bg-card focus:outline-hidden ${
            pathCheck === 'invalid'
              ? 'border-seal/60 bg-seal/5 focus:border-seal/70 focus:ring-1 focus:ring-seal/25'
              : validUnbound
                ? 'border-emerald-500/45 bg-emerald-500/5 focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/20'
                : isWeb
                  ? 'border-line/60 bg-line/25 focus:border-seal/50 focus:ring-1 focus:ring-indigo-500/30'
                  : 'border-line/60 bg-line/25 focus:border-seal/50 focus:ring-1 focus:ring-blue-500/30'
          }`}
        />
        <button
          type="button"
          onClick={handlePickLocalFile}
          onPointerDown={(e) => e.stopPropagation()}
          title={t('Choose a local file and copy it to @files/')}
          className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-ink-faint transition hover:bg-line/70 hover:text-seal cursor-pointer"
        >
          <FolderOpen size={12} />
        </button>
      </div>
    </div>
  )
})
