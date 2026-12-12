/*
 * 内置 DOCX 编辑器的**重运行时**：OOXML 解析、分页排版与编辑都在这份懒加载包里。
 *
 * 为什么单独拆一个文件：@docx-editor.dev/core 的包体不小，只有真的打开 .docx 时
 * 才该下载它；页签加载器（DocxDocView）先读字节、再挂这份组件。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { DocxEditor, type DocxEditorRef } from '@docx-editor.dev/react'
import { zhCN } from '@docx-editor.dev/i18n'
import { AlertCircle, Eye, Pencil, RotateCw, X } from 'lucide-react'
import type { DocView } from '../../../learn/types'
import {
  goToHeading as jumpToHeading,
  ZOOM_MAX,
  ZOOM_MIN,
} from '@docx-editor.dev/core/editor'
import '@docx-editor.dev/react/styles.css'
import { t } from '../../../i18n'
import { isDarkTheme, useAppearance } from '../../../lib/appearance'
import { markBinaryDocDirty, registerBinaryDoc, unregisterBinaryDoc } from '../../../learn/binaryDocs'
import DocxSidebar, { type DocxOutlineHeading } from './DocxSidebar'
import { isUserDocxChange } from './docxDirty'
import './docx-theme.css'

/** 顶栏激活区域：编辑区顶部这 70px 内移动鼠标，就把收起的顶栏淡入 */
const TOPBAR_REVEAL_HEIGHT = 70

export interface DocxEditorRuntimeProps {
  tabId: string
  bytes: Uint8Array
  title: string
  /** 在眼前吗：Ctrl+S 只在该页签激活时接管 */
  active: boolean
  /** false = 只读浏览（默认）；true = 用户手动切到编辑 */
  editing: boolean
  onViewChange: (view: DocView) => void
  /** 写回原文件；成功返回 null，失败返回一句可直接显示的话 */
  onSaveBytes: (bytes: Uint8Array) => Promise<string | null>
  onToast: (message: string) => void
  /** 脏标记变化（外层据此决定外部改文件时要不要自动重载） */
  onDirtyChange?: (dirty: boolean) => void
}

/**
 * 保存按钮 / Ctrl+S 共用同一条保存链。
 *
 * 编辑器内部维护撤销栈与选区；这里只从 ref 取当前序列化结果，再走二进制定点写回，
 * 不重建 document，因此保存完不会丢光标。
 */
export default function DocxEditorRuntime({
  tabId,
  bytes,
  title,
  active,
  editing,
  onViewChange,
  onSaveBytes,
  onToast,
  onDirtyChange,
}: DocxEditorRuntimeProps) {
  const editorRef = useRef<DocxEditorRef | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [outline, setOutline] = useState<DocxOutlineHeading[]>([])
  const [topbarOpen, setTopbarOpen] = useState(false)
  const inFlightRef = useRef<Promise<boolean> | null>(null)
  const { theme: appTheme } = useAppearance()
  // 编辑器只认 light/dark/system；跟随系统时让它自己监听 OS，显式主题按应用这一套映射。
  const colorMode = appTheme === 'system' ? 'system' : isDarkTheme(appTheme) ? 'dark' : 'light'

  const markDirty = useCallback(
    (next: boolean) => {
      setDirty(next)
      markBinaryDocDirty(tabId, next)
      onDirtyChange?.(next)
    },
    [onDirtyChange, tabId],
  )

  const save = useCallback((): Promise<boolean> => {
    // 保存进行中时复用同一个 promise：用户刚点保存又立刻关页签，关闭流程要等它落盘，
    // 不能因为 saving=true 就判定失败。
    if (inFlightRef.current) return inFlightRef.current
    const editor = editorRef.current
    if (!editor) return Promise.resolve(false)
    const run = (async (): Promise<boolean> => {
      setSaving(true)
      setSaveError(null)
      try {
        const buf = await editor.save()
        if (!buf) {
          setSaveError(t('编辑器还没有准备好，稍后再试'))
          return false
        }
        const error = await onSaveBytes(new Uint8Array(buf))
        if (error) {
          setSaveError(error)
          onToast(error)
          return false
        }
        markDirty(false)
        onToast(t('已保存「{0}」', title))
        return true
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setSaveError(message || t('保存失败'))
        onToast(message || t('保存失败'))
        return false
      } finally {
        setSaving(false)
      }
    })()
    inFlightRef.current = run
    void run.finally(() => {
      if (inFlightRef.current === run) inFlightRef.current = null
    })
    return run
  }, [markDirty, onSaveBytes, onToast, title])

  // 保存函数会随 saving 状态重建；登记到关闭流程时用 ref 转一层，
  // 避免每次 saving 变化都触发“注销 → 清脏 → 重登记”，把未保存标记误清掉。
  const saveRef = useRef<() => Promise<boolean>>(async () => false)
  useEffect(() => {
    saveRef.current = save
  }, [save])
  useEffect(() => {
    registerBinaryDoc(tabId, () => saveRef.current())
    return () => unregisterBinaryDoc(tabId)
  }, [tabId])

  const refreshOutline = useCallback((): void => {
    const editor = editorRef.current?.getEditor()
    setOutline(editor ? [...editor.getOutline()] : [])
  }, [])

  const goToOutline = useCallback((blockId: string): void => {
    const editor = editorRef.current?.getEditor()
    if (editor) jumpToHeading(editor, blockId)
  }, [])

  // Ctrl + 滚轮直接缩放视图（触控板捏合也会带 ctrlKey）。捕获阶段截住，
  // 既阻止 Chromium 自己缩放整个窗口，也不让编辑器的其它滚轮处理抢走这一步。
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return
      const editor = editorRef.current?.getEditor()
      if (!editor) return
      event.preventDefault()
      event.stopPropagation()
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
      const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(editor.getZoom() * factor * 100) / 100))
      editor.setZoom(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => el.removeEventListener('wheel', onWheel, true)
  }, [])

  // Ctrl+S：捕获阶段先截住，避免全局“保存当前文档”把它当成普通文本页签。
  useEffect(() => {
    if (!active) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
        event.preventDefault()
        event.stopImmediatePropagation()
        void save()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [active, save])

  return (
    <div ref={containerRef} className="unyra-docx relative flex min-h-0 flex-1 bg-paper-deep">
      <DocxSidebar
        dirty={dirty}
        editing={editing}
        saving={saving}
        saveError={saveError}
        onSave={() => void save()}
        outline={outline}
        onRefreshOutline={refreshOutline}
        onGoTo={goToOutline}
      />
      <div
        className="unyra-docx-editor-area relative min-h-0 min-w-0 flex-1"
        data-topbar-open={topbarOpen ? 'true' : undefined}
        onMouseMove={(event) => {
          const top = event.currentTarget.getBoundingClientRect().top
          setTopbarOpen(event.clientY - top <= TOPBAR_REVEAL_HEIGHT)
        }}
        onMouseLeave={() => setTopbarOpen(false)}
      >
        <DocxEditor
          ref={editorRef}
          document={bytes}
          // 只带宿主能用的字体；文档里声明了本机没有的字时，排版会自行回退。
          // 字体替换提示只会打断阅读与编辑，这里直接关掉，不把“缺字体”当成用户要处理的事情。
          fonts={[]}
          fontNotice={false}
          mode={editing ? 'edit' : 'view'}
          title={title}
          i18n={zhCN}
          locale="zh-CN"
          measurementUnit="cm"
          colorMode={colorMode}
          menu={false}
          rulers={false}
          navigation={false}
          onSave={() => void save()}
          onReady={() => markDirty(false)}
          onChange={(change) => {
            if (isUserDocxChange(change)) markDirty(true)
          }}
          className="h-full"
        />

        {/*
          保存是用户按了按钮才有反馈的动作；失败只画成左边栏一枚红图标、再飘一句
          toast，很容易被当成“没反应”。这里留一条常驻的错误条，把原因和重试放在
          视线里——尤其是 WPS / Word 正锁着原文件的时候。
        */}
        {saveError && (
          <div className="unyra-docx-save-error" role="alert">
            <AlertCircle size={14} className="unyra-docx-save-error__icon" />
            <span className="unyra-docx-save-error__text">{saveError}</span>
            <button
              type="button"
              className="unyra-docx-save-error__retry"
              onClick={() => void save()}
              disabled={saving}
            >
              <RotateCw size={12} className={saving ? 'animate-spin' : undefined} />
              {t('重试')}
            </button>
            <button
              type="button"
              className="unyra-docx-save-error__close"
              aria-label={t('关闭')}
              title={t('关闭')}
              onClick={() => setSaveError(null)}
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>
      {/* 默认只读浏览；编辑是显式动作，按钮常驻在左上/右上，不用去翻菜单 */}
      <button
        type="button"
        className="unyra-docx-mode-toggle"
        aria-pressed={editing}
        title={editing ? t('切换到预览模式') : t('切换到编辑模式')}
        onClick={() => onViewChange(editing ? 'preview' : 'source')}
      >
        {editing ? <Eye size={14} /> : <Pencil size={14} />}
        <span>{editing ? t('预览') : t('编辑')}</span>
      </button>
    </div>
  )
}
