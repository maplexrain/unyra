/**
 * Built-in prompt file page: opens one built-in section as a **read-only document**.
 *
 * Content shares its source with the settings list (learn/ai/promptFiles → promptSections /
 * workSystem), so there is no second assembly here; it just fetches the original section body by
 * agent + layer + file id. External prompts do not go through here: they are XML under prompts/
 * (compatible with old md) and edited in a normal local file tab.
 *
 * Preview and 'edit (read-only)' share the same body: the latter just lays the source into the
 * SourceEditor, keeping line numbers, folding and Vim browsing; write transactions are blocked by
 * readOnly, so no draft is produced.
 *
 * The preview chunks the body by XML top-level tags: the left outline lists each block, clicking
 * scrolls to it; without tags the whole body is one block.
 */
import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, Check, Copy, FileText, ListTree, Lock } from 'lucide-react'
import { defaultAgentNameOf } from '../../../agent/agentProfile'
import { loadAgentSettings, subscribeAgentSettings } from '../../../agent/settings'
import { listPromptFiles } from '../../../learn/ai/promptFiles'
import MarkdownView from '../../MarkdownView'
import SourceEditor from '../SourceEditor'
import { parsePromptXml } from '../../../lib/promptXml'
import { renderNote } from '../../../lib/markdown'
import { t } from '../../../i18n'
import { countPromptWords } from '../../../lib/promptWordCount'
import type { PromptFileLayer } from '../../../agent/promptFiles'
import type { AgentProfileId } from '../../../agent/agentProfile'

const ignoreReadOnlyChange = () => undefined

export function PromptFileView({
  agentId,
  layer,
  fileId,
  onBack,
}: {
  agentId: AgentProfileId
  layer: PromptFileLayer
  fileId: string
  /** Top 'back to agent page and close this page'; the button is not rendered when no target is passed. */
  onBack?: () => void
}) {
  const settings = useSyncExternalStore(subscribeAgentSettings, loadAgentSettings, loadAgentSettings)
  // Built-in agents use the built-in face under their own id; external agents use the same id on the blank face that only shares the execution base.
  const builtinAgent = agentId
  const file = useMemo(
    () => listPromptFiles(agentId, layer, settings.promptFiles, [], builtinAgent).find((item) => item.id === fileId),
    [agentId, builtinAgent, layer, settings.promptFiles, fileId],
  )
  const [mode, setMode] = useState<'preview' | 'source'>('preview')
  const [copied, setCopied] = useState(false)
  const [activeBlock, setActiveBlock] = useState(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const blocks = useMemo(() => parsePromptXml(file?.content ?? ''), [file?.content])
  const blockHtml = useMemo(() => blocks.map((block) => renderNote(block.body)), [blocks])

  if (!file) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-paper px-6 text-center text-[12.5px] leading-relaxed text-ink-faint">
        {t('This built-in prompt file is no longer in the prompt list.')}
      </div>
    )
  }

  const agentName = settings.profiles?.[agentId]?.name?.trim() || defaultAgentNameOf(agentId)
  const wordCount = countPromptWords(file.content)
  const active = Math.min(activeBlock, Math.max(0, blocks.length - 1))

  const jumpTo = (index: number) => {
    const wrap = scrollRef.current
    const target = wrap?.querySelector<HTMLElement>(`[data-prompt-block="${index}"]`)
    if (!wrap || !target) return
    const delta = target.getBoundingClientRect().top - wrap.getBoundingClientRect().top
    wrap.scrollTo({ top: wrap.scrollTop + delta - 12, behavior: 'smooth' })
    setActiveBlock(index)
  }

  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(file.content)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // When the clipboard is refused by the system, keep the source selectable; do not fake 'copied'.
    }
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-paper">
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line/70 px-4 py-2">
        <FileText size={14} className="shrink-0 text-seal" />
        <span className="min-w-0 truncate text-[12.5px] font-semibold text-ink-strong">
          {t(file.name)}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-line/45 px-2 py-0.5 text-[10.5px] text-ink-soft">
          <Lock size={10} />
          {t('Built-in · read-only')}
        </span>
        <span
          data-prompt-word-count
          className="shrink-0 whitespace-nowrap text-[10.5px] tabular-nums text-ink-faint"
          title={t('Word count of this prompt')}
        >
          {t('{0} words', wordCount)}
        </span>
        <span className="hidden shrink-0 text-[11px] text-ink-faint lg:inline">
          {agentName} · {layer === 'role' ? t('role layer') : t('Work layer')}
        </span>
        <div data-prompt-actions className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5">
          <button
            type="button"
            data-prompt-copy
            onClick={copyAll}
            title={copied ? t('Copied') : t('Copy full prompt')}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line/70 bg-paper px-2 py-1 text-[10.5px] text-ink-soft transition hover:border-line-strong hover:bg-line/30 hover:text-ink-strong"
          >
            {copied ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={12} />}
            {copied ? t('Copied') : t('Copy')}
          </button>
          <div
            role="group"
            aria-label={t('View mode')}
            className="inline-flex shrink-0 items-center overflow-hidden rounded-md border border-line/70 bg-paper-deep/40 p-0.5"
          >
            <button
              type="button"
              data-prompt-mode="preview"
              aria-pressed={mode === 'preview'}
              onClick={() => setMode('preview')}
              className={`rounded px-2 py-0.5 text-[10.5px] transition ${
                mode === 'preview'
                  ? 'bg-ink-strong text-paper'
                  : 'text-ink-faint hover:bg-line/35 hover:text-ink-strong'
              }`}
            >
              {t('Preview')}
            </button>
            <button
              type="button"
              data-prompt-mode="source"
              aria-pressed={mode === 'source'}
              onClick={() => setMode('source')}
              className={`rounded px-2 py-0.5 text-[10.5px] transition ${
                mode === 'source'
                  ? 'bg-ink-strong text-paper'
                  : 'text-ink-faint hover:bg-line/35 hover:text-ink-strong'
              }`}
            >
              {t('Edit (read-only)')}
            </button>
          </div>
          {onBack && (
            <button
              type="button"
              data-prompt-back
              onClick={onBack}
              title={t('Back to agent page and close this page')}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line/70 bg-paper px-2 py-1 text-[10.5px] text-ink-soft transition hover:border-line-strong hover:bg-line/30 hover:text-ink-strong"
            >
              <ArrowLeft size={12} />
              {t('Back to agent page and close this page')}
            </button>
          )}
        </div>
      </header>
      {mode === 'source' ? (
        <div data-prompt-source className="moji-selectable flex min-h-0 flex-1 flex-col">
          <SourceEditor
            value={file.content}
            onChange={ignoreReadOnlyChange}
            state="saved"
            label={t(file.name)}
            ext=".xml"
            readOnly
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <aside
            data-prompt-outline
            className="w-[clamp(148px,16vw,188px)] shrink-0 overflow-y-auto border-r border-line/60 bg-paper-deep/20 px-2.5 py-4"
          >
            <div className="flex items-center gap-1.5 px-1.5 pb-2 text-[11px] font-semibold text-ink-soft">
              <ListTree size={12} className="text-seal/80" />
              <span>{t('Folder')}</span>
              <span className="ml-auto tabular-nums text-ink-faint">{blocks.length}</span>
            </div>
            {blocks.length ? (
              <nav aria-label={t('Prompt outline')} className="flex flex-col gap-0.5">
                {blocks.map((block, index) => (
                  <button
                    key={`${block.tag}-${index}`}
                    type="button"
                    data-prompt-outline-item={index}
                    aria-current={index === active ? 'true' : undefined}
                    onClick={() => jumpTo(index)}
                    className={`flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] transition ${
                      index === active
                        ? 'bg-seal/10 font-medium text-seal-deep'
                        : 'text-ink-soft hover:bg-line/35 hover:text-ink-strong'
                    }`}
                  >
                    <span className="w-4 shrink-0 text-right text-[10px] tabular-nums text-ink-faint">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{t(block.title)}</span>
                  </button>
                ))}
              </nav>
            ) : (
              <p className="px-1.5 text-[11px] text-ink-faint">{t('No blocks to list')}</p>
            )}
          </aside>
          <div
            ref={scrollRef}
            data-prompt-preview-body
            className="moji-selectable min-w-0 flex-1 overflow-auto"
          >
            <article className="mx-auto flex w-full max-w-[880px] flex-col gap-3 px-7 py-6">
              {blocks.length ? (
                blocks.map((block, index) => (
                  <section
                    key={`${block.tag}-${index}`}
                    data-prompt-block={index}
                    className="scroll-mt-4 rounded-xl border border-line/70 bg-card/35 p-4"
                  >
                    <header className="mb-2 flex items-center gap-2">
                      <span className="text-[12px] font-semibold text-ink-strong">{t(block.title)}</span>
                      {block.tag ? (
                        <code className="rounded bg-line/55 px-1.5 py-px text-[10px] text-ink-faint">
                          {block.tag}
                        </code>
                      ) : null}
                    </header>
                    {block.body ? (
                      <MarkdownView html={blockHtml[index] ?? ''} className="moji-agent-md" />
                    ) : (
                      <p className="text-[12px] text-ink-faint">{t('This block is empty.')}</p>
                    )}
                  </section>
                ))
              ) : (
                <p className="text-[12.5px] text-ink-faint">{t('This prompt is empty.')}</p>
              )}
            </article>
          </div>
        </div>
      )}
    </div>
  )
}
