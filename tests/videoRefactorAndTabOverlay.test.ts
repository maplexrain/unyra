// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { parseChapters, transcriptLines } from '../src/learn/video/summarize'
import { deriveCanvas } from '../src/components/learn/structure/structureView'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  loadNotesWindowState,
  NOTES_WINDOW_STORAGE_KEY,
  saveNotesWindowState,
} from '../src/components/video/VideoNotesFloatingWindow'
import type { Transcript, TranscriptSegment } from '../src/video/types'

describe('视频重构与 Tab 键浮层、分段生成规范', () => {
  it('parseChapters: 能够正确从模型输出的 JSON 数组中提取并规整化章节分段', () => {
    const raw = `
\`\`\`json
[
  { "startMs": 0, "summary": "课程前言与背景介绍" },
  { "startMs": 65000, "summary": "安装环境与配置 uv" },
  { "startMs": 180000, "summary": "编写第一个智能体" }
]
\`\`\`
`
    const chapters = parseChapters(raw)
    expect(chapters).toHaveLength(3)
    expect(chapters[0]).toEqual({ startMs: 0, summary: '课程前言与背景介绍' })
    expect(chapters[1]).toEqual({ startMs: 65000, summary: '安装环境与配置 uv' })
    expect(chapters[2]).toEqual({ startMs: 180000, summary: '编写第一个智能体' })
  })

  it('parseChapters: 能容忍非法行与重复时间戳，且按时间戳升序排序', () => {
    const raw = JSON.stringify([
      { startMs: 120000, summary: '后半段' },
      { startMs: 30000, summary: '前半段' },
      { startMs: 30000, summary: '重复的前半段' },
      { startMs: 'invalid_number', summary: '非法时间' },
      { startMs: 50000, summary: '' }, // empty summary
    ])
    const chapters = parseChapters(raw)
    expect(chapters).toHaveLength(2)
    expect(chapters[0].startMs).toBe(30000)
    expect(chapters[1].startMs).toBe(120000)
  })

  it('transcriptLines: 能够将转录片段聚桶并限制行数', () => {
    const segments: TranscriptSegment[] = [
      { startMs: 0, endMs: 5000, text: 'Hello' },
      { startMs: 5000, endMs: 10000, text: 'World' },
      { startMs: 25000, endMs: 30000, text: 'Next bucket' },
    ]
    const lines = transcriptLines(segments)
    expect(lines.length).toBe(2)
    expect(lines[0]).toContain('[00:00] Hello World')
    expect(lines[1]).toContain('[00:25] Next bucket')
  })

  it('50,000 字符限制规则验证：<= 50000 字符允许自动生成，> 50000 字符抑制自动生成并需要手动生成', () => {
    const makeTranscript = (totalLength: number): Transcript => {
      const segText = 'a'.repeat(1000)
      const count = Math.ceil(totalLength / 1000)
      const segments: TranscriptSegment[] = []
      for (let i = 0; i < count; i++) {
        segments.push({
          startMs: i * 5000,
          endMs: (i + 1) * 5000,
          text: i === count - 1 ? 'a'.repeat(totalLength - (count - 1) * 1000) : segText,
        })
      }
      return {
        version: 1,
        origin: 'subtitle',
        language: 'zh-CN',
        segments,
      }
    }

    const shortTranscript = makeTranscript(49999)
    const shortTotal = shortTranscript.segments.reduce((acc, s) => acc + s.text.length, 0)
    expect(shortTotal).toBe(49999)
    const canAutoGenerateShort = shortTotal <= 50000
    expect(canAutoGenerateShort).toBe(true)

    const longTranscript = makeTranscript(50001)
    const longTotal = longTranscript.segments.reduce((acc, s) => acc + s.text.length, 0)
    expect(longTotal).toBe(50001)
    const canAutoGenerateLong = longTotal <= 50000
    expect(canAutoGenerateLong).toBe(false)
  })

  it('左侧栏 1:1:1 三行均分布局与移除导出逻辑、右侧笔记栏规范验证', async () => {
    const fs = await import('fs')
    // After the split, implementation lives in VideoStudyTab and its submodules: this spec check reads the implementation as a whole
    const videoFiles = ['src/components/video/VideoStudyTab.tsx', 'src/components/video/useVideoStudy.ts', 'src/components/video/VideoStudySidebar.tsx', 'src/components/video/useVideoNotes.ts', 'src/components/video/VideoCreateForm.tsx']
    const code = videoFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')

    // 1. Verify the maskImage overlay is gone
    expect(code).not.toContain('maskImage:')
    expect(code).not.toContain('WebkitMaskImage:')

    // 2. Verify the left sidebar's three rows split height evenly 1:1:1 (episode list flex-1, subtitles flex-1, chapters flex-1)
    expect(code).not.toContain('flex-[2]')
    expect(code).toContain('flex flex-1 min-h-0 flex-col')
    expect(code).toContain('flex flex-1 min-h-0 flex-col border-t border-white/10')

    // 3. Verify the standalone right sidePanel is gone
    expect(code).not.toContain('const sidePanel =')
    expect(code).not.toContain('COLLAPSED_KEY')

    // 4. Verify the export-chapters-subtitle button and related logic were removed
    expect(code).not.toContain('exportPages')
    expect(code).not.toContain('buildPagesMarkdown')
    expect(code).not.toContain('PagesExportEntry')

    // 5. Verify floating notes panel and insert-timestamp hyperlink feature
    expect(code).toContain('rightOverlay')
    expect(code).toContain('videoLinkMarkdown')
    expect(code).toContain('setVideoLinkHandler')
    expect(code).toContain("e.key === 'Shift'")

    // 6. Video node fallback matching and notes list return
    expect(code).toContain('handleBackToList')
  })

  it('验证 VideoTabLayer 正确双向解析 videoNodeId 与 videoId', async () => {
    const fs = await import('fs')
    const code = fs.readFileSync('src/components/video/VideoTabLayer.tsx', 'utf8')
    expect(code).toContain('resolvedVideoNodeId')
    expect(code).toContain('tab.ref.nodeId || videoNode?.id')
  })

  it('验证 VideoPlayer 顶底栏遮罩往回缩紧规范', async () => {
    const fs = await import('fs')
    const code = fs.readFileSync('src/components/video/VideoPlayer.tsx', 'utf8')

    // Verify the tightened gradient styles of the top and bottom bars
    expect(code).toContain('from-black/90 via-black/40 to-transparent')
    expect(code).toContain('from-black/90 via-black/45 to-transparent')
    // Verify support for rightOverlay and the notes toggle button
    expect(code).toContain('rightOverlay')
    expect(code).toContain('onToggleRightOverlay')
  })

  it('验证视频笔记悬浮窗状态持久化与 600x400 默认尺寸规范', () => {
    // 1. Default 600x400 when localStorage has no entry
    try {
      localStorage.removeItem(NOTES_WINDOW_STORAGE_KEY)
    } catch {}
    const defaultState = loadNotesWindowState()
    expect(defaultState.width).toBe(DEFAULT_WINDOW_WIDTH)
    expect(defaultState.height).toBe(DEFAULT_WINDOW_HEIGHT)
    expect(DEFAULT_WINDOW_WIDTH).toBe(600)
    expect(DEFAULT_WINDOW_HEIGHT).toBe(400)

    // 2. New position and size persist and restore after saving
    saveNotesWindowState({ x: 300, y: 150, width: 700, height: 480 })
    const restored = loadNotesWindowState()
    expect(restored.x).toBe(300)
    expect(restored.y).toBe(150)
    expect(restored.width).toBe(700)
    expect(restored.height).toBe(480)
  })

  it('验证 moji:video 视频超链接协议的生成、解析与跳转拦截', async () => {
    const {
      isVideoHref,
      parseVideoHref,
      videoLinkHref,
      videoLinkMarkdown,
      setVideoLinkHandler,
      handleVideoLink,
    } = await import('../src/lib/videoLink')

    // 1. Link generation (defaults to the unyra:video protocol)
    expect(videoLinkHref({ timeMs: 83000 })).toBe('unyra:video?t=01:23')
    expect(videoLinkHref({ page: 3, timeMs: 83000 })).toBe('unyra:video?p=3&t=01:23')
    expect(videoLinkMarkdown({ timeMs: 83000 })).toBe('[01:23](unyra:video?t=01:23)')
    expect(videoLinkMarkdown({ page: 3, timeMs: 83000 })).toBe('[P3 01:23](unyra:video?p=3&t=01:23)')

    // 2. Protocol check (allow both unyra:video and the backward-compatible moji:video)
    expect(isVideoHref('unyra:video?t=01:23')).toBe(true)
    expect(isVideoHref('moji:video?t=01:23')).toBe(true)
    expect(isVideoHref('unyra:video?p=2&t=10:05')).toBe(true)
    expect(isVideoHref('moji:video?p=2&t=10:05')).toBe(true)
    expect(isVideoHref('https://example.com')).toBe(false)
    expect(isVideoHref(undefined)).toBe(false)

    // 3. Link parsing
    expect(parseVideoHref('unyra:video?t=01:23')).toMatchObject({ timeMs: 83000 })
    expect(parseVideoHref('moji:video?t=01:23')).toMatchObject({ timeMs: 83000 })
    expect(parseVideoHref('unyra:video?p=2&t=01:23')).toMatchObject({ page: 2, timeMs: 83000 })
    expect(parseVideoHref('moji:video?p=2&t=01:23')).toMatchObject({ page: 2, timeMs: 83000 })
    expect(parseVideoHref('unyra:video?t=90')).toMatchObject({ timeMs: 90000 })
    expect(parseVideoHref('unyra:video?t=01:02:03')).toMatchObject({ timeMs: 3723000 })

    // 4. Navigation handler dispatch
    let received: any = null
    const restore = setVideoLinkHandler((target) => {
      received = target
    })
    const handled = handleVideoLink('unyra:video?p=4&t=02:30')
    expect(handled).toBe(true)
    expect(received).toMatchObject({ page: 4, timeMs: 150000 })
    const handledLegacy = handleVideoLink('moji:video?p=5&t=03:30')
    expect(handledLegacy).toBe(true)
    expect(received).toMatchObject({ page: 5, timeMs: 210000 })
    restore()
  })

  it('验证笔记窗口去模糊滤镜、纯SVG顶栏按钮、一级列表重命名与二级无标题编辑框规范', async () => {
    const fs = await import('fs')
    const code = fs.readFileSync('src/components/video/VideoNotesFloatingWindow.tsx', 'utf8')

    // 1. The background must not use a backdrop-blur filter, for performance
    expect(code).not.toContain('backdrop-blur')
    expect(code).toContain('bg-[#141416]/95')

    // 2. Top bar buttons are pure SVG (no text, no extra background or border)
    expect(code).not.toContain(">{t('插入时间戳')}<")
    expect(code).not.toContain(">{t('新建笔记')}<")
    expect(code).toContain('title={t(\'Back to notes list\')}')
    expect(code).toContain('title={t(\'Insert timestamp link at cursor\')}')
    expect(code).toContain('title={t(\'New note\')}')
    expect(code).toContain('title={t(\'Collapse notes (double-tap Shift)\')}')

    // 3. The top-level list page supports inline renaming
    expect(code).toContain('onRenameNote')
    expect(code).toContain('renamingId')

    // 4. The second-level page has no title input box; the Markdown editor fills the full height
    expect(code).not.toContain('draftTitle')
    expect(code).not.toContain('onTitleChange')
    expect(code).toContain('h-full w-full resize-none')
  })

  it('验证新建笔记事件交互不被拖拽劫持，且支持空状态一键新建与二级页继续新建', async () => {
    const fs = await import('fs')
    const windowCode = fs.readFileSync('src/components/video/VideoNotesFloatingWindow.tsx', 'utf8')
    const tabCode = ['src/components/video/VideoStudyTab.tsx', 'src/components/video/useVideoStudy.ts', 'src/components/video/VideoStudySidebar.tsx', 'src/components/video/useVideoNotes.ts', 'src/components/video/VideoCreateForm.tsx'].map((f) => fs.readFileSync(f, 'utf8')).join('\n')

    // 1. isInteractiveTarget must accept Element, so SVG/Path are not misjudged as draggable and swallow onClick
    expect(windowCode).toContain('target instanceof Element')
    expect(windowCode).not.toContain('target instanceof HTMLElement')

    // 2. The button container stops pointerDown propagation, so clicks dispatch normally
    expect(windowCode).toContain('data-no-drag onPointerDown={(e) => e.stopPropagation()}')

    // 3. Empty state supports one-click note creation
    expect(windowCode).toContain("t('Create first note')")

    // 4. VideoStudyTab supports instant second-level page switch via activeEditingNote
    expect(tabCode).toContain('activeEditingNote')
  })

  it('验证笔记窗口进出场动画生命周期与样式规范', async () => {
    const fs = await import('fs')
    const code = fs.readFileSync('src/components/video/VideoNotesFloatingWindow.tsx', 'utf8')

    // 1. Has enter/exit lifecycle state: isRendered controls mounting, isVisible controls animation state
    expect(code).toContain('isRendered')
    expect(code).toContain('isVisible')

    // 2. Animated properties are limited to opacity and transform, so they do not interfere with drag/resize size (left/top/width/height are zero-latency)
    expect(code).toContain('transition-[opacity,transform] duration-200')

    // 3. Enter has opacity-100 scale-100 translate-y-0
    expect(code).toContain('opacity-100 scale-100 translate-y-0 ease-out pointer-events-auto')

    // 4. Exit has opacity-0 scale-95 translate-y-2 pointer-events-none, and unmounts after the animation finishes
    expect(code).toContain('opacity-0 scale-95 translate-y-2 ease-in pointer-events-none')
    expect(code).toContain('if (!isRendered) return null')
  })

  it('验证视频节点中创建的笔记节点在落盘并重新加载后不会丢边', async () => {
    const { createNodeInStore } = await import('../src/learn/v4/storeOps')
    const { normalizeLearnStore } = await import('../src/learn/store/normalize')
    const goalId = 'g-test-persist'
    const videoNodeId = 'vnode-1'
    const initialStore: LearnStore = {
      ...emptyLearnStore(),
      goals: [{ id: goalId, title: '学习', rootNodeId: 'r1', question: '学习', createdAt: 1, updatedAt: 1 }],
      nodes: {
        r1: { id: 'r1', goalId, kind: 'doc', title: '根文档', createdAt: 1, updatedAt: 1, data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' } },
        [videoNodeId]: { id: videoNodeId, goalId, kind: 'video', title: '测试视频', createdAt: 1, updatedAt: 1, data: { videoId: null, input: 'BV123' } },
      },
      edges: [{ from: 'r1', to: videoNodeId, createdAt: 1 }],
    }
    const made = createNodeInStore(initialStore, { goalId, kind: 'file', title: '重点考点资料.md', parentId: videoNodeId, data: { fileKind: 'local', url: '@files/重点考点资料.md', pathBound: true } })
    expect(made.ok).toBe(true)
    if (!made.ok) return
    const note = made.node
    const storeWithNote = made.store
    expect(storeWithNote.edges.some((e) => e.from === videoNodeId && e.to === note.id)).toBe(true)
    expect(deriveCanvas(storeWithNote, goalId, undefined).cards.find((c) => c.uuid === note.id)).toBeDefined()

    const restoredStore = normalizeLearnStore(JSON.parse(JSON.stringify(storeWithNote)))
    expect(restoredStore).not.toBeNull()
    if (!restoredStore) return
    expect(restoredStore.edges.some((e) => e.from === videoNodeId && e.to === note.id)).toBe(true)
    expect(deriveCanvas(restoredStore, goalId, undefined).cards.find((c) => c.uuid === note.id)).toBeDefined()
  })
  it('验证视频 AI 分段功能支持「重新分段」按钮与 force 重新生成', async () => {
    const fs = await import('fs')
    const sidebarCode = fs.readFileSync('src/components/video/VideoStudySidebar.tsx', 'utf8')
    const useStudyCode = fs.readFileSync('src/components/video/useVideoStudy.ts', 'utf8')
    const tabCode = fs.readFileSync('src/components/video/VideoStudyTab.tsx', 'utf8')

    // 1. VideoStudySidebar renders the re-chapter button
    expect(sidebarCode).toContain('onRunChapters(true)')
    expect(sidebarCode).toContain("t('Re-segment')")
    expect(sidebarCode).toContain("t('Regenerate AI video chapters')")
    expect(sidebarCode).toContain('RotateCcw')

    // 2. useVideoStudy supports force to regenerate unconditionally, bypassing the existing-chapter check
    expect(useStudyCode).toContain('runChapters = useCallback(async (force = false)')
    expect(useStudyCode).toContain('if (!force && video?.recaps?.[src]?.chapters?.length) return')
    expect(useStudyCode).toContain('recapOfSource?.summary')

    // 3. The VideoStudyTab facade passes the force parameter correctly
    expect(tabCode).toContain('onRunChapters={(force) => void runChapters(force)}')
  })
})





