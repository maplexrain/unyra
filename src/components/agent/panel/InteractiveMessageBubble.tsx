/**
 * One free-form interactive message: a persisted HTML + JS card in a sandboxed iframe.
 *
 * The iframe is `sandbox="allow-scripts"` with no `allow-same-origin`, so the card cannot read the
 * app, its localStorage or its cookies. The bridge below is the only channel: a nonce-tagged
 * postMessage protocol that answers three things — read-only api calls, state patches, and submit.
 *
 * The iframe is rebuilt only when its html/js changes. A status/state patch must never rebuild it:
 * that would wipe the form the person is filling in.
 */
import { useEffect, useRef, useState } from 'react'
import type { ChannelMessage } from '../../../agent/types'
import { t } from '../../../i18n'
import { subscribeAppearance } from '../../../lib/appearance'
import { readUserImage } from '../../../lib/storage'
import { resolveStaticResource } from '../../../learn/static/resolveRef'
import { liveLearnStore } from '../../../learn/store/live'
import {
  cancelInteractive,
  interactiveActionError,
  interactiveApiFor,
  setInteractiveState,
  submitInteractive,
} from '../../../learn/interactive/runtime'
import { buildInteractiveSrcDoc, interactiveCss, interactiveThemeCss, interactiveThemeKey, localImagePaths } from './interactiveDoc'

const MIN_HEIGHT = 120
const MAX_HEIGHT = 720

/** A card image alias is under its goal root; reject traversal before touching disk. */
function goalImageRel(path: string, goalId: string): string | null {
  if (/^(?:moji|unyra):static\//i.test(path)) {
    const store = liveLearnStore()
    return store ? resolveStaticResource(store, path, goalId)?.rel ?? null : null
  }
  let rel = ''
  let prefix = ''
  if (/^@files\//i.test(path)) {
    rel = path.replace(/^@files\//i, '')
    prefix = 'files/'
  } else if (/^@goal\//i.test(path)) {
    rel = path.replace(/^@goal\//i, '')
  } else return null
  rel = rel.split(/[?#]/, 1)[0] ?? ''
  try {
    rel = decodeURIComponent(rel)
  } catch {
    return null
  }
  if (!rel || rel.startsWith('/') || rel.includes('\\') || rel.split('/').includes('..')) return null
  return `goals/${goalId}/${prefix}${rel}`
}

function clampHeight(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.round(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, value)))
}

interface BridgeMessage {
  __moji?: string
  nonce?: string
  kind?: string
  id?: string
  name?: string
  args?: unknown[]
  result?: unknown
  state?: unknown
  height?: number
  message?: string
  css?: string
  theme?: string
  ok?: boolean
  error?: string
  value?: unknown
}

export function InteractiveMessageBubble({ message }: { message: ChannelMessage }) {
  const card = message.interactive
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const themeSignatureRef = useRef('')
  const [nonce] = useState(() => crypto.randomUUID())
  const [doc, setDoc] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [height, setHeight] = useState(() => clampHeight(card?.height ?? 260, 260))
  const [themeRevision, setThemeRevision] = useState(0)
  const status = card?.status ?? 'ready'
  const [localStatus, setLocalStatus] = useState(status)
  const wait = card?.wait === true

  // Palette changes are host attributes, not props of this message. Observe them so a live card can
  // re-tint without rebuilding its iframe (rebuilding would wipe a half-filled form).
  useEffect(() => {
    const root = document.documentElement
    let frame = 0
    const bump = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const css = interactiveThemeCss()
        const theme = interactiveThemeKey()
        const signature = `${theme}\u0000${css}`
        // Appearance also changes for widths and font scale; only re-post when the palette did.
        if (signature === themeSignatureRef.current) return
        themeSignatureRef.current = signature
        setThemeRevision((value) => value + 1)
      })
    }
    const observer = new MutationObserver(bump)
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-custom-theme', 'style'],
    })
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener?.('change', bump)
    const unsubscribe = subscribeAppearance(bump)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      media.removeEventListener?.('change', bump)
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const target = iframeRef.current?.contentWindow
    if (!target) return
    const css = interactiveThemeCss()
    const theme = interactiveThemeKey()
    themeSignatureRef.current = `${theme}\u0000${css}`
    target.postMessage(
      {
        __moji: 'interactive',
        nonce,
        kind: 'theme',
        css,
        theme,
      },
      '*',
    )
  }, [themeRevision, doc, nonce])

  useEffect(() => {
    setLocalStatus(status)
  }, [status])

  useEffect(() => {
    if (!card) return
    let alive = true
    setLoading(true)
    setError('')
    const goalId = card.origin?.goalId || message.goalId || ''
    const paths = localImagePaths(card.html).slice(0, 8)
    const assets = goalId
      ? Promise.all(
          paths.map(async (path) => {
            const rel = goalImageRel(path, goalId)
            if (!rel) return [path, ''] as const
            try {
              return [path, (await readUserImage(rel)) || ''] as const
            } catch {
              return [path, ''] as const
            }
          }),
        ).then((entries) => Object.fromEntries(entries.filter(([, url]) => url)) as Record<string, string>)
      : Promise.resolve({})
    void Promise.all([interactiveCss(card.html), assets])
      .then(([css, localAssets]) => {
        if (!alive) return
        setDoc(buildInteractiveSrcDoc(card, nonce, css, message.id, localAssets))
      })
      .catch((e) => {
        if (alive) setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [card?.html, card?.js, card?.origin?.goalId, message.goalId, message.id, nonce])

  useEffect(() => {
    const post = (payload: Record<string, unknown>) => {
      const target = iframeRef.current?.contentWindow
      if (target) target.postMessage({ __moji: 'interactive', nonce, ...payload }, '*')
    }
    const onMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) return
      const data = event.data as BridgeMessage | null
      if (!data || data.__moji !== 'interactive' || data.nonce !== nonce) return
      const reply = (ok: boolean, value?: unknown, messageText?: string) => {
        if (!data.id) return
        post({ kind: 'result', id: data.id, ok, ...(ok ? { value } : { error: messageText ?? 'Call failed.' }) })
      }
      if (data.kind === 'height') {
        setHeight(clampHeight(Number(data.height ?? 0), 260))
        return
      }
      if (data.kind === 'error') {
        setError(data.message ?? '')
        return
      }
      if (data.kind === 'api') {
        const call = interactiveApiFor(message.id)
        if (!call) {
          reply(false, undefined, 'This card is no longer live; reload the conversation and try again.')
          return
        }
        void Promise.resolve(call(data.name ?? '', Array.isArray(data.args) ? data.args : []))
          .then((value) => {
            const actionError = interactiveActionError(data.name ?? '', value)
            if (actionError) reply(false, undefined, actionError)
            else reply(true, value)
          })
          .catch((e) => reply(false, undefined, e instanceof Error ? e.message : String(e)))
        return
      }
      if (data.kind === 'state') {
        const r = setInteractiveState(message, data.state)
        reply(r.ok, undefined, r.error)
        return
      }
      if (data.kind === 'submit') {
        const r = submitInteractive(message, data.result)
        if (r.ok) setLocalStatus('submitted')
        reply(r.ok, r.ok ? { ok: true } : undefined, r.error)
        return
      }
      if (data.kind === 'resize') {
        setHeight(clampHeight(Number(data.height ?? 0), 260))
        return
      }
      if (data.kind === 'close') {
        cancelInteractive(message, { notify: false })
        setLocalStatus('cancelled')
        reply(true, { ok: true })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [message.id, nonce])

  if (!card) return null

  const cardStatus =
    localStatus === 'submitted' ? (
      <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
        {t('Submitted')}
      </span>
    ) : localStatus === 'cancelled' ? (
      <span className="rounded-full bg-ink/5 px-2 py-0.5 text-[11px] font-medium text-ink-soft">
        {t('Cancelled')}
      </span>
    ) : wait ? (
      <span className="rounded-full bg-seal/10 px-2 py-0.5 text-[11px] font-medium text-seal">
        {t('Waiting for you')}
      </span>
    ) : null

  return (
    <div
      data-interactive-card
      data-interactive-status={localStatus}
      className="relative w-full overflow-hidden rounded-xl border border-ink/10 bg-bubble-agent text-ink"
    >
      <div className="flex items-start gap-2 border-b border-ink/8 px-3.5 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium text-ink-strong">{card.title}</div>
          {card.description ? (
            <div className="mt-0.5 text-[11px] leading-relaxed text-ink-soft">{card.description}</div>
          ) : null}
        </div>
        {cardStatus}
      </div>

      {error ? (
        <div className="px-3.5 py-3 text-[12px] leading-relaxed text-red-600">
          {t('This card could not run: {0}', error)}
        </div>
      ) : loading || !doc ? (
        <div className="px-3.5 py-6 text-center text-[12px] text-ink-soft">{t('Loading…')}</div>
      ) : (
        <iframe
          ref={iframeRef}
          title={card.title}
          sandbox="allow-scripts"
          srcDoc={doc}
          className="block w-full border-0 bg-transparent"
          style={{ height }}
          onLoad={() => {
            // A theme change while the document was loading can land on the old (about:blank) window.
            iframeRef.current?.contentWindow?.postMessage(
              {
                __moji: 'interactive',
                nonce,
                kind: 'theme',
                css: interactiveThemeCss(),
                theme: interactiveThemeKey(),
              },
              '*',
            )
          }}
        />
      )}

      {wait && localStatus === 'ready' ? (
        <div className="flex items-center justify-end gap-2 border-t border-ink/8 px-3.5 py-2">
          <button
            type="button"
            className="rounded-md bg-ink px-3 py-1.5 text-[12px] font-medium text-white hover:opacity-90"
            onClick={() => {
              const r = submitInteractive(message, { continued: true })
              if (r.ok) setLocalStatus('submitted')
              else setError(r.error ?? 'Could not continue.')
            }}
          >
            {t('Continue')}
          </button>
        </div>
      ) : null}

      {localStatus === 'submitted' && card.result !== undefined ? (
        <div
          data-interactive-result
          className="max-h-24 overflow-auto border-t border-ink/8 px-3.5 py-2 text-[11px] leading-relaxed text-ink-soft"
        >
          {String(JSON.stringify(card.result)).slice(0, 1000)}
        </div>
      ) : null}
    </div>
  )
}