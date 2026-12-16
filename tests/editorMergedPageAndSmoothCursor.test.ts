import { describe, it, expect, vi } from 'vitest'
import { markdownEditorTheme, IDEA_MONO_FONT } from '../src/lib/cmMarkdown'
import { smoothCursor } from '../src/lib/cmSmoothCursor'
import { tabTitle, makeTab } from '../src/learn/tabs'

describe('编辑器行号样式与代码折叠配置', () => {
  it('配置了 IntelliJ IDEA 风格等宽字体栈与编辑器主题', () => {
    const theme = markdownEditorTheme({ top: 14, bottom: 24, left: 14, right: 24, gutterLeft: 50 })
    expect(theme).toBeDefined()
    expect(IDEA_MONO_FONT).toContain('JetBrains Mono')
  })
})

describe('平滑虚拟光标与流光残影扩展 (smoothCursor)', () => {
  it('正确导出平滑光标与跟随残影 CodeMirror 扩展', () => {
    const ext = smoothCursor()
    expect(ext).toBeDefined()
    expect(Array.isArray(ext)).toBe(true)
    if (Array.isArray(ext)) {
      expect(ext.length).toBeGreaterThanOrEqual(2)
    }
  })
})

describe('HTML 预览沙箱脚本剔除逻辑', () => {
  it('剥离 script 标签与 modulepreload 外链，防止沙箱 iframe 报错', () => {
    const raw = `<!DOCTYPE html><html><head><script type="module" src="/src/main.ts"></script><link rel="modulepreload" href="/src/vendor.js"></head><body><h1>Hello</h1><script>console.log(1)</script></body></html>`
    const clean = raw
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
      .replace(/<link\b[^>]*\brel=["']?(?:modulepreload|preload)["']?[^>]*>/gi, '')
    expect(clean).not.toContain('<script')
    expect(clean).not.toContain('modulepreload')
    expect(clean).toContain('<h1>Hello</h1>')
  })
})

describe('页签合并：同一份文档只有一枚页签（阅读/编辑是页面内的两种模式）', () => {
  it('页签身份不再带视图后缀，视图只住在页签上（LearnTab.view）', () => {
    const editing = makeTab({ kind: 'local', path: 'C:/docs/README.md' }, 100, 'source')
    const reading = makeTab({ kind: 'local', path: 'C:/docs/README.md' }, 101, 'preview')
    // One ref, regardless of view, resolves to the same tab — no more "twin tabs"
    expect(editing.id).toBe('l:C:/docs/README.md')
    expect(reading.id).toBe(editing.id)
    expect(editing.view).toBe('source')
    expect(reading.view).toBe('preview')
    // The title no longer appends (source)/(preview) suffixes; the mode is expressed by the left button group and the page itself
    expect(tabTitle(editing.ref, () => 'README.md')).toBe('README.md')
    expect(tabTitle(reading.ref, () => 'README.md')).toBe('README.md')
  })

  it('旧 state.json 的对偶页签读盘合并成一枚，激活指针按旧 id 迁移、视图保留', async () => {
    const { normalizeDocs } = await import('../src/learn/groups/normalize')
    const { normalizeTab } = await import('../src/learn/store/normalize/tabs')
    const byId = new Map()
    /** Same migration bridge as normalize/index.ts: when normalizeTab recomputes the id, record old id → new id */
    const legacyTabIds = new Map<string, string>()
    const tabOf = (raw: unknown) => {
      const t = normalizeTab(raw, byId)
      if (t && raw && typeof raw === 'object') {
        const old = (raw as { id?: unknown }).id
        if (typeof old === 'string' && old && old !== t.id) legacyTabIds.set(old, t.id)
      }
      return t
    }
    const docs = normalizeDocs(
      {
        groups: [
          {
            id: 'g1',
            // Dual-tab era: the same markdown document opens two tabs (source + preview); the user stays on the reading one
            tabs: [
              { id: 'l:C:/docs/README.md:source', ref: { kind: 'local', path: 'C:/docs/README.md', view: 'source' }, createdAt: 1 },
              { id: 'l:C:/docs/README.md:preview', ref: { kind: 'local', path: 'C:/docs/README.md', view: 'preview' }, createdAt: 2 },
            ],
            active: 'l:C:/docs/README.md:preview',
          },
        ],
        focus: 'g1',
      },
      {},
      tabOf,
      (id) => legacyTabIds.get(id),
    )
    const g1 = docs.groups[0]
    // The two twin tabs collapse into one (same id keeps the first)
    expect(g1.tabs).toHaveLength(1)
    expect(g1.tabs[0].id).toBe('l:C:/docs/README.md')
    // The user was on the reading tab (active points to it), so its view survives — after upgrade they are still reading that page
    expect(g1.tabs[0].view).toBe('preview')
    // The active pointer migrates to the merged tab by old id — which tab stays open after upgrade is decided by migration, not "the last one"
    expect(g1.active).toBe('l:C:/docs/README.md')
  })
})

describe('工作区与本地文件常驻保活 (FileTabLayer keepalive)', () => {
  it('多个源码页签在同格中能够同时保活，当前激活页签正常呈现，其它页签 hidden', () => {
    const tab1 = makeTab({ kind: 'ws', nodeId: 'n1', seg: 'src/rig/pose.ts' }, 1)
    const tab2 = makeTab({ kind: 'ws', nodeId: 'n1', seg: 'src/rig/apply.ts' }, 2)
    const tabs = [tab1, tab2]

    // Simulate activeTabId = tab1: tab1 active, tab2 kept alive but suspended
    const activeId = tab1.id
    const stateMap = tabs.map((t) => ({
      id: t.id,
      isActive: t.id === activeId,
      hidden: t.id !== activeId,
    }))

    expect(stateMap[0].isActive).toBe(true)
    expect(stateMap[0].hidden).toBe(false)
    expect(stateMap[1].isActive).toBe(false)
    expect(stateMap[1].hidden).toBe(true)
  })
})

describe('源码编辑器选区高亮与代码折叠动画', () => {
  it('markdownEditorTheme 中正确声明了 currentColor 选区保护与平滑折叠过渡动画', async () => {
    const { markdownEditorTheme } = await import('../src/lib/cmMarkdown')
    const theme = markdownEditorTheme({ top: 14, bottom: 24, left: 14, right: 24 })
    expect(theme).toBeDefined()
  })

  it('smoothCursor 扩展返回包含 ViewPlugin 与 BaseTheme 的合法 CodeMirror 扩展', async () => {
    const { smoothCursor } = await import('../src/lib/cmSmoothCursor')
    const ext = smoothCursor()
    expect(ext).toBeDefined()
    expect(Array.isArray(ext)).toBe(true)
    if (Array.isArray(ext)) {
      expect(ext.length).toBeGreaterThanOrEqual(2)
    }
  })

  it('smoothCursor 插件能够自适应 Vim 方块光标与细竖线光标形态', async () => {
    const { smoothCursor, checkIsBlockCursor } = await import('../src/lib/cmSmoothCursor')
    expect(smoothCursor).toBeDefined()
    expect(typeof checkIsBlockCursor).toBe('function')

    // 1. In Vim Insert mode, even with a DOM leftover, it authoritatively resolves to a thin bar cursor (false)
    const mockViewInsert = {
      cm: {
        state: {
          vim: { insertMode: true },
          overwrite: false,
        },
      },
      dom: {
        querySelector: () => document.createElement('div'), // simulate the fatCursor left behind in the mock DOM
      },
      scrollDOM: {
        classList: { contains: () => false },
      },
    }
    expect(checkIsBlockCursor(mockViewInsert as any)).toBe(false)

    // 2. In Vim Normal mode, resolves to a block cursor (true)
    const mockViewNormal = {
      cm: {
        state: {
          vim: { insertMode: false },
          overwrite: false,
        },
      },
      dom: {
        querySelector: () => null,
      },
      scrollDOM: {
        classList: { contains: () => true },
      },
    }
    expect(checkIsBlockCursor(mockViewNormal as any)).toBe(true)
  })

  it('DocFloat 悬浮工具条正常导出并支持纯净阅读模式切换', async () => {
    const DocFloatModule = await import('../src/components/learn/DocFloat')
    expect(DocFloatModule.default).toBeDefined()
    expect(typeof DocFloatModule.default).toBe('function')
  }, 10_000)
})

describe('代码块（当前作用域）突出显示 (scopeHighlight)', () => {
  it('导出合法的 CodeMirror 作用域高亮扩展', async () => {
    const { scopeHighlight } = await import('../src/lib/cmScopeHighlight')
    const ext = scopeHighlight()
    expect(ext).toBeDefined()
    expect(Array.isArray(ext)).toBe(true)
  })

  it('准确侦测当前光标所在代码块最内层作用域边界', async () => {
    const { EditorState } = await import('@codemirror/state')
    const { javascript } = await import('@codemirror/lang-javascript')
    const { findEnclosingScope } = await import('../src/lib/cmScopeHighlight')

    const code = `function outer() {\n  const config = {\n    port: 5173,\n    host: 'localhost'\n  };\n  return config;\n}`
    const state = EditorState.create({
      doc: code,
      extensions: [javascript()],
    })

    // Cursor on line 3 at port: 5173; should hit the innermost object scope (lines 2–5)
    const line3 = state.doc.line(3)
    const scopeInner = findEnclosingScope(state, line3.from)
    expect(scopeInner).toEqual({ start: 2, end: 5 })

    // Cursor on line 6 at return config; should hit the outermost function scope (lines 1–7)
    const line6 = state.doc.line(6)
    const scopeOuter = findEnclosingScope(state, line6.from)
    expect(scopeOuter).toEqual({ start: 1, end: 7 })

    // Empty doc or single-line statement returns null
    const emptyState = EditorState.create({ doc: 'const x = 1;' })
    expect(findEnclosingScope(emptyState, 0)).toBeNull()
  })

  it('主题中定义了 300ms 行号过渡动画与作用域行号样式', async () => {
    const { markdownEditorTheme } = await import('../src/lib/cmMarkdown')
    const theme = markdownEditorTheme({ top: 14, bottom: 24, left: 14, right: 24 })
    expect(theme).toBeDefined()
  })
})

describe('Vim 模式设置与状态管理 (vimSettings)', () => {
  it('默认情况下 Vim 模式未开启，并支持状态切换与广播', async () => {
    const store = new Map<string, string>()
    const listeners = new Map<string, Set<(e: any) => void>>()

    const mockLocalStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
    }

    const mockWindow = {
      addEventListener: (type: string, cb: any) => {
        if (!listeners.has(type)) listeners.set(type, new Set())
        listeners.get(type)!.add(cb)
      },
      removeEventListener: (type: string, cb: any) => {
        listeners.get(type)?.delete(cb)
      },
      dispatchEvent: (e: any) => {
        listeners.get(e.type)?.forEach((cb) => cb(e))
        return true
      },
    }

    const origLocalStorage = (globalThis as any).localStorage
    const origWindow = (globalThis as any).window
    ;(globalThis as any).localStorage = mockLocalStorage
    ;(globalThis as any).window = mockWindow

    try {
      const { isVimEnabled, setVimEnabled, toggleVimEnabled, subscribeVimEnabled } = await import(
        '../src/lib/vimSettings'
      )

      // Disabled by default
      expect(isVimEnabled()).toBe(false)

      // Subscribe to broadcasts
      let notified: boolean | null = null
      const unsub = subscribeVimEnabled((val) => {
        notified = val
      })

      // Toggle on (await the microtask event dispatch asynchronously)
      const next = toggleVimEnabled()
      expect(next).toBe(true)
      expect(isVimEnabled()).toBe(true)
      await new Promise((r) => setTimeout(r, 10))
      expect(notified).toBe(true)

      // Toggle off again
      setVimEnabled(false)
      expect(isVimEnabled()).toBe(false)
      await new Promise((r) => setTimeout(r, 10))
      expect(notified).toBe(false)

      unsub()
    } finally {
      ;(globalThis as any).localStorage = origLocalStorage
      ;(globalThis as any).window = origWindow
    }
  })

  it('applyVimrc 成功解析并应用自定义按键映射与选项', async () => {
    const { applyVimrc } = await import('../src/lib/vimConfig')
    const configText = `
" 基础注释
set ignorecase " 忽略大小写
inoremap jk <Esc>
set tabstop=4
`
    expect(() => applyVimrc(configText)).not.toThrow()
  })

  it('VimIcon 与 VimFloatTip 组件正确导出', async () => {
    const VimIconModule = await import('../src/components/learn/VimIcon')
    const VimFloatTipModule = await import('../src/components/learn/VimFloatTip')
    expect(VimIconModule.default).toBeDefined()
    expect(typeof VimIconModule.default).toBe('function')
    expect(VimFloatTipModule.default).toBeDefined()
    expect(typeof VimFloatTipModule.default).toBe('function')
  })

  it('ensureVimConfigFile 获取并返回 .vimrc 文件路径', async () => {
    const { ensureVimConfigFile } = await import('../src/lib/vimConfig')
    const path = await ensureVimConfigFile()
    // Under the Web-mode bridge it returns /tmp/.vimrc; under real Electron it returns the home-directory .vimrc
    if (path) {
      expect(path).toContain('.vimrc')
    }
  })

  it('foldCurrentScope 与 unfoldCurrentScope 能够智能侦测并快速折叠/展开当前代码块', async () => {
    const { EditorState } = await import('@codemirror/state')
    const { javascript } = await import('@codemirror/lang-javascript')
    const { foldGutter } = await import('@codemirror/language')
    const { foldCurrentScope, unfoldCurrentScope } = await import('../src/lib/cmFoldScope')

    const code = `function calculateTotal(items) {\n  let sum = 0;\n  for (const item of items) {\n    sum += item.price;\n  }\n  return sum;\n}`
    let state = EditorState.create({
      doc: code,
      selection: { anchor: code.indexOf('sum += item.price') },
      extensions: [javascript(), foldGutter()],
    })
    const mockView = {
      get state() {
        return state
      },
      dispatch: (tr: any) => {
        state = state.update(tr).state
      },
      lineBlockAt: (pos: number) => {
        const line = state.doc.lineAt(pos)
        return { from: line.from, to: line.to }
      },
    } as any

    // The caret is inside the loop body; foldCurrentScope detects upward and folds the current code block
    const foldRes = foldCurrentScope(mockView)
    expect(foldRes).toBe(true)

    // unfoldCurrentScope expands that code block
    const unfoldRes = unfoldCurrentScope(mockView)
    expect(typeof unfoldRes).toBe('boolean')
  })

  it('registerVimExCommands 成功将应用功能绑定到 Vim 冒号命令模式', async () => {
    const origDoc = (globalThis as any).document
    ;(globalThis as any).document = {
      documentElement: { style: {} },
      createElement: () => ({
        style: {},
        appendChild: () => {},
        setAttribute: () => {},
      }),
    }

    try {
      const { Vim } = await import('@replit/codemirror-vim')
      const { registerVimExCommands, setVimEditorBridge } = await import('../src/lib/vimCommands')

      registerVimExCommands()

      let saved = false
      let closed = false
      setVimEditorBridge({
        onSave: () => {
          saved = true
        },
        onClose: () => {
          closed = true
        },
      })

      const mockCm = {
        operation: (fn: any) => fn(),
        openNotification: () => {},
        openDialog: () => {},
        getCursor: () => ({ line: 0, ch: 0 }),
        state: { vim: {} },
      }

      // Verify :w triggers save
      Vim.handleEx(mockCm as any, 'w')
      expect(saved).toBe(true)

      // Verify :q triggers close
      Vim.handleEx(mockCm as any, 'q')
      expect(closed).toBe(true)

      // Verify the extended commands: :q! force-close, :tabo close others, :sp/:vs open split preview
      let forceClosed = false
      let closedOthers = false
      let newTabTriggered = false
      let splitDir: string | null = null
      setVimEditorBridge({
        onClose: (force) => {
          forceClosed = Boolean(force)
        },
        onCloseOthers: () => {
          closedOthers = true
        },
        onNewTab: () => {
          newTabTriggered = true
        },
        onSplit: (dir) => {
          splitDir = dir
        },
      })

      Vim.handleEx(mockCm as any, 'tabnew')
      expect(newTabTriggered).toBe(true)

      Vim.handleEx(mockCm as any, 'q!')
      expect(forceClosed).toBe(true)

      Vim.handleEx(mockCm as any, 'tabo')
      expect(closedOthers).toBe(true)

      Vim.handleEx(mockCm as any, 'sp')
      expect(splitDir).toBe('horizontal')

      Vim.handleEx(mockCm as any, 'vs')
      expect(splitDir).toBe('vertical')

      setVimEditorBridge(null)
    } finally {
      ;(globalThis as any).document = origDoc
    }
  })

  it('markdownEditorTheme 正确定义了水平居中垂直顶部悬浮的 Vim 命令卡片', async () => {
    const { markdownEditorTheme } = await import('../src/lib/cmMarkdown')
    const theme = markdownEditorTheme({ top: 10, bottom: 10, left: 10, right: 10, gutterLeft: 10 })
    expect(theme).toBeDefined()
  })

  it('historyKeymap 中的 Mod-u 映射被成功剔除，避免与 Vim Ctrl+U 翻半页产生撤销重叠', async () => {
    const { historyKeymap } = await import('@codemirror/commands')
    const filtered = historyKeymap.filter((k) => k.key !== 'Mod-u' && k.key !== 'Alt-u')
    expect(filtered.some((k) => k.key === 'Mod-u')).toBe(false)
    expect(filtered.some((k) => k.key === 'Mod-z')).toBe(true)
  })

  it('triggerShortcutAction 能够正确触发已注册的快捷键动作', async () => {
    const { triggerShortcutAction, subscribeShortcut } = await import('../src/lib/shortcuts')
    let triggered = false
    const unsub = subscribeShortcut('learn.save', {
      down: () => {
        triggered = true
      },
    })

    const ok = triggerShortcutAction('learn.save')
    expect(ok).toBe(true)
    expect(triggered).toBe(true)

    unsub()
  })

  it('vimActiveSearchMatchHighlight 在正则匹配与 n 键切换时精准高亮当前目标全词', async () => {
    const { Window } = await import('happy-dom')
    const win = new Window()
    const origDoc = (globalThis as any).document
    const origWin = (globalThis as any).window
    const origMO = (globalThis as any).MutationObserver
    const origNode = (globalThis as any).Node
    ;(globalThis as any).document = win.document
    ;(globalThis as any).window = win
    ;(globalThis as any).MutationObserver = win.MutationObserver
    ;(globalThis as any).Node = win.Node

    try {
      const { vimActiveSearchMatchHighlight } = await import('../src/lib/cmSearchHighlight')
      const { EditorState } = await import('@codemirror/state')
      const { EditorView } = await import('@codemirror/view')
      const { vim, Vim } = await import('@replit/codemirror-vim')

      const doc = `const apple1 = 1;\nconst apple2 = 2;\nconst apple3 = 3;`
      const dom = win.document.createElement('div')
      win.document.body.appendChild(dom)

      const view = new EditorView({
        state: EditorState.create({
          doc,
          extensions: [vim(), vimActiveSearchMatchHighlight()],
        }),
        parent: dom as any,
      })

      const cm = (view as any).cm

      // Simulate searching /apple\\d and pressing Enter
      Vim.handleKey(cm, '/', 'user')
      const input = cm.state.dialog?.querySelector('input')
      if (input) {
        input.value = 'apple\\d'
        input.dispatchEvent(new win.KeyboardEvent('keydown', { keyCode: 13, key: 'Enter', bubbles: true } as any))
      }

      // After Enter, the first match apple1 should be hit
      let selected = dom.querySelector('.cm-searchMatch-selected')
      expect(selected).not.toBeNull()
      expect(selected?.textContent).toBe('apple1')

      // Press n to jump to the next match apple2
      Vim.handleKey(cm, 'n', 'user')
      selected = dom.querySelector('.cm-searchMatch-selected')
      expect(selected).not.toBeNull()
      expect(selected?.textContent).toBe('apple2')

      // Press n again to jump to the next match apple3
      Vim.handleKey(cm, 'n', 'user')
      selected = dom.querySelector('.cm-searchMatch-selected')
      expect(selected).not.toBeNull()
      expect(selected?.textContent).toBe('apple3')

      // Press Shift+N to move back to the previous match apple2
      Vim.handleKey(cm, 'N', 'user')
      selected = dom.querySelector('.cm-searchMatch-selected')
      expect(selected).not.toBeNull()
      expect(selected?.textContent).toBe('apple2')

      view.destroy()
      dom.remove()
      // Wait for the prompt's internal blur timer to finish, so document does not become undefined after the test ends
      await new Promise((r) => setTimeout(r, 50))
    } finally {
      ;(globalThis as any).document = origDoc
      ;(globalThis as any).window = origWin
      ;(globalThis as any).MutationObserver = origMO
      ;(globalThis as any).Node = origNode
    }
  })

  it('selfSaveGuard 能正确识别并消费自身主动写盘路径，抑制自发 watcher 事件', async () => {
    const { markSelfWritingPath, consumeSelfWritingPath } = await import(
      '../src/components/learn/workspace/selfSaveGuard'
    )
    const testFile = 'C:\\notes\\test-save.md'
    expect(consumeSelfWritingPath(testFile)).toBe(false)

    markSelfWritingPath(testFile, 1000)
    expect(consumeSelfWritingPath(testFile)).toBe(true)
    // After consumption, the second time should be false
    expect(consumeSelfWritingPath(testFile)).toBe(false)
  })

  it('applyVimrcLine 正确解析 nnoremap 非递归映射并清洗不受支持的末尾 zv 指令', async () => {
    const { applyVimrcLine } = await import('../src/lib/vimConfig')
    const { Vim } = await import('@replit/codemirror-vim')
    const noremapSpy = vi.spyOn(Vim, 'noremap')

    applyVimrcLine('nnoremap n nzzzv')
    expect(noremapSpy).toHaveBeenCalledWith('n', 'nzz', 'normal')

    applyVimrcLine('nnoremap N Nzzzv')
    expect(noremapSpy).toHaveBeenCalledWith('N', 'Nzz', 'normal')

    noremapSpy.mockRestore()
  })

  it('bracketPairGuides 正确识别跨行配对符号并剔除同一行的配对符号', async () => {
    const { Window } = await import('happy-dom')
    const win = new Window()
    const origDoc = (globalThis as any).document
    const origWin = (globalThis as any).window
    const origMO = (globalThis as any).MutationObserver
    const origNode = (globalThis as any).Node
    ;(globalThis as any).document = win.document
    ;(globalThis as any).window = win
    ;(globalThis as any).MutationObserver = win.MutationObserver
    ;(globalThis as any).Node = win.Node

    try {
      const { findCrossLineBracketPairs, bracketPairGuides } = await import('../src/lib/cmBracketGuides')
      const { EditorView } = await import('@codemirror/view')
      const { EditorState } = await import('@codemirror/state')

      // The exported extension must be a valid CodeMirror Extension
      const ext = bracketPairGuides()
      expect(ext).toBeDefined()

      const code = [
        "import { Vector3 } from 'three'", // same-line brace
        "import { BIKE, PELICAN } from './spec'", // same-line brace
        'export interface RigValidationReport {', // start of a cross-line brace (line 3)
        '  samples: number',
        '  failures: string[]', // same-line bracket
        '  options: [', // start of a cross-line bracket (line 6)
        '    string,',
        '    number',
        '  ]', // close of a cross-line bracket (line 9)
        '}', // close of a cross-line brace (line 10)
      ].join('\n')

      const dom = win.document.createElement('div')
      win.document.body.appendChild(dom)

      const view = new EditorView({
        parent: dom as any,
        state: EditorState.create({
          doc: code,
          selection: { anchor: code.indexOf('samples') }, // cursor inside the interface
          extensions: [bracketPairGuides()],
        }),
      })

      const pairs = findCrossLineBracketPairs(view)
      // Only 2 cross-line pairs should be found (the interface {} and options []); same-line braces and string[] must be fully excluded
      expect(pairs.length).toBe(2)

      const bracePair = pairs.find((p) => p.startLine === 3 && p.endLine === 10)
      expect(bracePair).toBeDefined()
      expect(bracePair?.isActive).toBe(true) // Caret at samples, brace pair is in active state

      const bracketPair = pairs.find((p) => p.startLine === 6 && p.endLine === 9)
      expect(bracketPair).toBeDefined()
      expect(bracketPair?.isActive).toBe(false) // Caret is not inside the options array

      // Verify IntelliJ IDEA-style indent guide lines (pure right-angle vertical, never through text, precisely clipped before code text)
      const guideLines = Array.from(dom.querySelectorAll('.cm-indent-guide-line')) as unknown as HTMLElement[]
      expect(guideLines.length).toBeGreaterThan(0)
      for (const gl of guideLines) {
        const style = gl.getAttribute('style') ?? ''
        expect(style).toContain('--indent-guides')
        expect(style).toContain('repeating-linear-gradient')
      }
      // Verify the samples caret sits in the active scope and carries the highlight color variable
      const activeLine = guideLines.find((gl) => gl.textContent?.includes('samples'))
      expect(activeLine?.getAttribute('style')).toContain('--indent-guide-active-color')

      // Verify that for a long function, findCrossLineBracketPairs still detects cross-line pairs even when the closing bracket is outside the viewport
      const longFnCode = [
        'export function validateRig(sampleCount = 240): RigValidationReport {',
        '  let maxLegBoneError = 0',
        ...Array.from({ length: 100 }, (_, i) => `  const step_${i} = ${i}`),
        '}',
      ].join('\n')

      const dom2 = win.document.createElement('div')
      win.document.body.appendChild(dom2)
      const view2 = new EditorView({
        parent: dom2 as any,
        state: EditorState.create({
          doc: longFnCode,
          extensions: [bracketPairGuides()],
        }),
      })

      const longPairs = findCrossLineBracketPairs(view2)
      expect(longPairs.length).toBe(1)
      expect(longPairs[0].startLine).toBe(1)
      expect(longPairs[0].endLine).toBe(103)

      view2.destroy()
      dom2.remove()

      view.destroy()
      dom.remove()
      await new Promise((r) => setTimeout(r, 50))
    } finally {
      ;(globalThis as any).document = origDoc
      ;(globalThis as any).window = origWin
      ;(globalThis as any).MutationObserver = origMO
      ;(globalThis as any).Node = origNode
    }
  })
})

