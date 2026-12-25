/**
 * Dedicated prompts attached to an Agent entity.
 *
 * This is not a prompt file: the body lives directly in profile.prompts and is persisted
 * alongside setting.yaml, so prompts can be created / edited / deleted here without opening
 * a local-file tab. They are split into role / work layers, and only the matching layer's
 * system prompt is injected.
 */
import { useState } from 'react'
import { Check, FileText, PenLine, Plus, Trash2, X } from 'lucide-react'
import type { AgentPrompt } from '../../../../agent/agentProfile'
import { t } from '../../../../i18n'
import { countPromptWords } from '../../../../lib/promptWordCount'

export function AgentPromptsSection({
  layer,
  prompts,
  onChange,
}: {
  layer: 'role' | 'work'
  prompts: AgentPrompt[]
  onChange: (next: AgentPrompt[]) => void
}) {
  const [draft, setDraft] = useState<AgentPrompt | null>(null)
  const [error, setError] = useState('')

  const visible = prompts.filter((prompt) => (prompt.layer ?? 'role') === layer)

  const startNew = () => {
    setError('')
    setDraft({ id: crypto.randomUUID(), name: '', layer, content: '' })
  }

  const save = () => {
    if (!draft) return
    const name = draft.name.trim()
    const content = draft.content.trim()
    if (!name) {
      setError(t('Give this exclusive prompt a name first'))
      return
    }
    if (!content) {
      setError(t('Prompt body cannot be empty'))
      return
    }
    const next = { ...draft, name, content, layer }
    const exists = prompts.some((prompt) => prompt.id === next.id)
    onChange(exists ? prompts.map((prompt) => (prompt.id === next.id ? next : prompt)) : [...prompts, next])
    setDraft(null)
    setError('')
  }

  const remove = (id: string) => {
    onChange(prompts.filter((prompt) => prompt.id !== id))
    if (draft?.id === id) setDraft(null)
  }

  return (
    <div data-agent-prompts className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="text-[11.5px] font-semibold text-ink-strong">{t('Exclusive prompts')}</span>
        <span className="min-w-0 truncate text-[10.5px] text-ink-faint">
          {t('Attached directly to this agent entity and injected by role/work layer, outside the shared prompt library')}
        </span>
        <button
          type="button"
          onClick={startNew}
          className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md border border-line/70 px-2 py-1 text-[12px] text-ink-soft hover:bg-line/35"
        >
          <Plus size={13} />
          {t('New exclusive prompt')}
        </button>
      </div>

      {visible.length === 0 && !draft ? (
        <p className="rounded-lg border border-dashed border-line/70 px-3 py-2 text-[11.5px] text-ink-faint">
          {t('No exclusive prompts in this layer yet. They belong only to this agent and do not appear in the shared prompt library.')}
        </p>
      ) : null}

      {visible.length > 0 ? (
        <ul className="flex flex-col divide-y divide-line/50 rounded-lg border border-line/70 bg-paper-deep/30">
          {visible.map((prompt) => (
            <li key={prompt.id} className="group flex items-center gap-1.5 px-2.5 py-2">
              <FileText size={12} className="shrink-0 text-seal/70" />
              <button
                type="button"
                onClick={() => {
                  setError('')
                  setDraft({ ...prompt, layer })
                }}
                className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-ink-strong hover:text-seal"
                title={t('Edit this exclusive prompt')}
              >
                {prompt.name}
              </button>
              <span className="shrink-0 rounded bg-seal/10 px-1.5 py-px text-[10px] text-seal">
                {t('Exclusive')}
              </span>
              <span className="shrink-0 whitespace-nowrap text-[10.5px] tabular-nums text-ink-faint">
                {t('{0} words', countPromptWords(prompt.content))}
              </span>
              <button
                type="button"
                onClick={() => {
                  setError('')
                  setDraft({ ...prompt, layer })
                }}
                className="rounded p-0.5 text-ink-faint hover:bg-line/40 hover:text-ink"
                title={t('Edit')}
              >
                <PenLine size={13} />
              </button>
              <button
                type="button"
                onClick={() => remove(prompt.id)}
                className="rounded p-0.5 text-ink-faint hover:bg-rose-500/10 hover:text-rose-500"
                title={t('Delete')}
              >
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {draft ? (
        <div className="flex flex-col gap-2 rounded-lg border border-seal/30 bg-paper-deep/30 p-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-ink-soft">
              {prompts.some((prompt) => prompt.id === draft.id) ? t('Edit exclusive prompt') : t('New exclusive prompt')}
            </span>
            <button
              type="button"
              onClick={() => {
                setDraft(null)
                setError('')
              }}
              className="ml-auto rounded p-0.5 text-ink-faint hover:bg-line/35"
              title={t('Close')}
            >
              <X size={13} />
            </button>
          </div>
          <input
            autoFocus
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
            placeholder={t('Prompt name')}
            className="rounded-md border border-line/70 bg-paper px-2 py-1.5 text-[12px] text-ink-strong outline-none focus:border-line-strong"
          />
          <textarea
            value={draft.content}
            onChange={(event) => setDraft({ ...draft, content: event.target.value })}
            placeholder={t('Describe this instruction: scope, required rules, output format…')}
            rows={8}
            className="min-h-[150px] resize-y rounded-md border border-line/70 bg-paper px-2 py-1.5 font-mono text-[11.5px] leading-relaxed text-ink-strong outline-none focus:border-line-strong"
          />
          {error ? <p className="text-[11px] text-rose-500">{error}</p> : null}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10.5px] text-ink-faint">
              {t('After saving, it joins the {0}-layer system prompt from the next round.', layer === 'role' ? t('role') : t('work'))}
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setDraft(null)
                  setError('')
                }}
                className="rounded-md px-2 py-1 text-[11px] text-ink-faint hover:bg-line/35"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                onClick={save}
                className="inline-flex items-center gap-1 rounded-md bg-ink-strong px-2.5 py-1 text-[11px] font-medium text-paper"
              >
                <Check size={12} />
                {t('Save')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
