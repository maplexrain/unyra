// @vitest-environment happy-dom
/**
 * Integration cases for the editor command-line takeover bridge (installVimPromptBridge in lib/commandBarFocus).
 *
 * After the unified command input box, `:` in the editor no longer opens the CodeMirror native command panel,
 * but summons the global command bar (GlobalVimCommandBar) — the contract is pinned here with the **real vim() extension**:
 * - the colon template is taken over (the native panel no longer appears); the '/' search prompt falls back to the native panel;
 * - Enter: the entered text returns through the hand-back channel to vim's callback (the processCommand path), exactly once;
 * - Cancel (undefined): the callback does not fire, and vim's command-line state is cleared (subsequent keys do not hang);
 * - Repeated installation is idempotent.
 */
import { describe, expect, it, beforeEach } from 'vitest'
import { EditorView } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { Vim, vim } from '@replit/codemirror-vim'
import {
  installVimPromptBridge,
  setGlobalCommandBarOpener,
  type CommandBarOpenOpts,
} from '../src/lib/commandBarFocus'

/** Simulate the options vim-core showPrompt passes to openDialog (Esc branch self-closes) */
const promptOptions = {
  onKeyDown: (e: KeyboardEvent, _input: string, close: () => void) => {
    if (e.key === 'Escape') {
      close()
      return true
    }
    return false
  },
}

/** Build an editor with the vim() extension */
function makeView(): EditorView {
  const host = document.createElement('div')
  document.body.appendChild(host)
  return new EditorView({
    parent: host,
    state: EditorState.create({ doc: 'const a = 1\n', extensions: [vim()] }),
  })
}

type CmAdapter = {
  openDialog: (template: HTMLElement, callback?: (v?: string) => void, options?: object) => unknown
}

function cmOf(view: EditorView): CmAdapter {
  return (view as unknown as { cm: CmAdapter }).cm
}

/** Real DOM template: textContent is vim's prompt prefix ('/' or ':') */
function templateOf(prefix: string): HTMLElement {
  const el = document.createElement('div')
  el.textContent = prefix
  return el
}

let received: string | undefined


describe('编辑器命令行接管桥', () => {
  beforeEach(() => {
    setGlobalCommandBarOpener(null)
    received = undefined
    document.body.innerHTML = ''
  })

  it('冒号模板被接管：唤起全局命令栏并带上交回通道；原生面板不出现', () => {
    const view = makeView()
    installVimPromptBridge(view)
    let captured: CommandBarOpenOpts | null = null
    setGlobalCommandBarOpener((o) => {
      captured = o ?? null
    })

    cmOf(view).openDialog(templateOf(':'), (v) => {
      received = v
    }, promptOptions)

    expect(captured).not.toBeNull()
    expect(captured!.prefill).toBe('')
    expect(typeof captured!.onFinish).toBe('function')
    expect(document.querySelector('.cm-vim-panel')).toBeNull()
  })

  it('Enter：输入文本经交回通道回到 vim 的回调；重复交回被拦（只执行一次）', () => {
    const view = makeView()
    installVimPromptBridge(view)
    let captured: CommandBarOpenOpts | null = null
    setGlobalCommandBarOpener((o) => {
      captured = o ?? null
    })

    cmOf(view).openDialog(templateOf(':'), (v) => {
      received = v
    }, promptOptions)

    captured!.onFinish!('w')
    expect(received).toBe('w')
    captured!.onFinish!('q')
    expect(received).toBe('w')
  })

  it('取消：交回 undefined 不调回调，且 vim 状态被清干净（后续按键不卡死）', () => {
    const view = makeView()
    installVimPromptBridge(view)
    let captured: CommandBarOpenOpts | null = null
    setGlobalCommandBarOpener((o) => {
      captured = o ?? null
    })
    const cm = cmOf(view)

    cm.openDialog(templateOf(':'), (v) => {
      received = v
    }, promptOptions)
    captured!.onFinish!(undefined)

    expect(received).toBeUndefined()
    // After cancel, vim still works: entering insert mode and reopening the command line neither throws nor hangs
    expect(() => Vim.handleKey(cm as unknown as Parameters<typeof Vim.handleKey>[0], 'i', 'test')).not.toThrow()
    expect(() => Vim.handleKey(cm as unknown as Parameters<typeof Vim.handleKey>[0], ':', 'test')).not.toThrow()
  })

  it('端到端：编辑器里按 : 直接唤起全局命令栏，不开原生面板', () => {
    const view = makeView()
    installVimPromptBridge(view)
    let captured: CommandBarOpenOpts | null = null
    setGlobalCommandBarOpener((o) => {
      captured = o ?? null
    })
    const cm = cmOf(view)

    Vim.handleKey(cm as unknown as Parameters<typeof Vim.handleKey>[0], ':', 'test')

    expect(captured).not.toBeNull()
    expect(document.querySelector('.cm-vim-panel')).toBeNull()
  })

  it('搜索提示（/）被接管：统一唤起全局命令栏，不开原生面板', () => {
    const view = makeView()
    installVimPromptBridge(view)
    let woken = 0
    let capturedOpts: any = null
    setGlobalCommandBarOpener((o) => {
      woken++
      capturedOpts = o
    })

    cmOf(view).openDialog(templateOf('/'), () => {}, {})

    expect(woken).toBe(1)
    expect(capturedOpts?.mode).toBe('/')
    expect(document.querySelector('.cm-vim-panel')).toBeNull()
  })

  it('实时增量搜索：输入变化时通过 onQueryChange 实时通知 Vim 高亮与拼音扩展', () => {
    const view = makeView()
    installVimPromptBridge(view)
    let capturedOpts: any = null
    setGlobalCommandBarOpener((o) => {
      capturedOpts = o ?? null
    })

    let keyUpCalls: string[] = []
    cmOf(view).openDialog(
      templateOf('/'),
      () => {},
      {
        onKeyUp: (_e: KeyboardEvent, query: string) => {
          keyUpCalls.push(query)
        },
      } as any,
    )

    expect(typeof capturedOpts?.onQueryChange).toBe('function')
    capturedOpts!.onQueryChange!('const')
    expect(keyUpCalls).toContain('const')
  })

  it('非命令与搜索提示：回落原生面板', () => {
    const view = makeView()
    installVimPromptBridge(view)
    let woken = 0
    setGlobalCommandBarOpener(() => {
      woken++
    })

    // Pass a generic template that is neither :, /, nor ? (e.g. a confirm prompt)
    const customTemplate = document.createElement('div')
    customTemplate.innerHTML = '<span>Are you sure?</span><input type="text"/>'
    cmOf(view).openDialog(customTemplate, () => {}, {})

    expect(woken).toBe(0)
    expect(document.querySelector('.cm-vim-panel')).not.toBeNull()
  })

  it('幂等：重复安装不叠加包装', () => {
    const view = makeView()
    installVimPromptBridge(view)
    const first = cmOf(view).openDialog
    installVimPromptBridge(view)
    expect(cmOf(view).openDialog).toBe(first)
  })
})
