/**
 * 插件确认框 / 输入框的宿主。
 *
 * 插件 API 只能拿到 Promise，真正的 UI 必须在 React 树里；这个组件把
 * `setPluginDialogHost` 注册给 App，队列串行处理，避免多个插件同时弹框时
 * 互相盖住。确认框复用应用现有的 ConfirmDialog，输入框沿用同一套视觉。
 */
import { useEffect, useRef, useState } from 'react'
import ConfirmDialog from '../ConfirmDialog'
import ModalScrim from '../ModalScrim'
import { setPluginDialogHost, type PluginConfirmOptions, type PluginPromptOptions } from '../../lib/pluginHost'
import { t } from '../../i18n'

type Request =
  | { id: number; kind: 'confirm'; opts: PluginConfirmOptions; resolve: (ok: boolean) => void }
  | { id: number; kind: 'prompt'; opts: PluginPromptOptions; resolve: (value: string | null) => void }

let nextRequestId = 0

export default function PluginDialogHost() {
  const [queue, setQueue] = useState<Request[]>([])
  const current = queue[0] ?? null

  useEffect(() => {
    return setPluginDialogHost({
      confirm(opts) {
        return new Promise<boolean>((resolve) => {
          const id = ++nextRequestId
          setQueue((items) => [...items, { id, kind: 'confirm', opts, resolve }])
        })
      },
      prompt(opts) {
        return new Promise<string | null>((resolve) => {
          const id = ++nextRequestId
          setQueue((items) => [...items, { id, kind: 'prompt', opts, resolve }])
        })
      },
    })
  }, [])

  // 处理器随每次渲染重建，捕获的是当下队首请求；出队后队列变化会再触发渲染。
  const settle = (value: boolean | string | null) => {
    const req = current
    if (!req) return
    if (req.kind === 'confirm') req.resolve(value === true)
    else req.resolve(typeof value === 'string' ? value : null)
    setQueue((items) => items.slice(1))
  }

  if (!current) return null

  if (current.kind === 'confirm') {
    return (
      <ConfirmDialog
        title={current.opts.title}
        message={current.opts.message ?? ''}
        confirmLabel={current.opts.confirmLabel ?? t('确认')}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
      />
    )
  }

  return <PromptDialog key={current.id} opts={current.opts} onDone={settle} />
}

function PromptDialog({ opts, onDone }: { opts: PluginPromptOptions; onDone: (value: string | null) => void }) {
  const [value, setValue] = useState(opts.defaultValue ?? '')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const cancel = () => onDone(null)
  const submit = () => onDone(value)

  return (
    <ModalScrim z="z-[60]" onClose={cancel}>
      <div
        role="dialog"
        aria-label={opts.title}
        className="moji-dialog-in w-full max-w-[520px] rounded-2xl border border-line-strong bg-paper shadow-[0_24px_64px_rgba(31,27,23,0.3)]"
      >
        <div className="border-b border-line px-6 py-4">
          <h2 className="text-[16px] font-semibold text-ink-strong">{opts.title}</h2>
        </div>
        <div className="px-6 py-5">
          {opts.message && <p className="mb-3 whitespace-pre-line text-[13px] leading-relaxed text-ink-soft">{opts.message}</p>}
          <input
            ref={inputRef}
            type={opts.password ? 'password' : 'text'}
            value={value}
            placeholder={opts.placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                submit()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                cancel()
              }
            }}
            className="w-full rounded-lg border border-line bg-card px-3 py-2 text-[14px] text-ink outline-none focus:border-seal/70 focus:ring-2 focus:ring-seal/20"
          />
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-line px-6 py-4">
          <button
            type="button"
            onClick={cancel}
            className="rounded-lg px-4 py-2 text-[13px] text-ink-soft transition hover:bg-line/60 hover:text-ink"
          >
            {opts.cancelLabel ?? t('取消')}
          </button>
          <button
            type="button"
            onClick={submit}
            className="rounded-lg bg-seal px-4 py-2 text-[13px] font-medium text-white shadow-sm transition hover:bg-seal-deep"
          >
            {opts.confirmLabel ?? t('确认')}
          </button>
        </div>
      </div>
    </ModalScrim>
  )
}
