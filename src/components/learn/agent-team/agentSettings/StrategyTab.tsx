/**
 * The 'strategy' tab of the single-Agent settings: the role and work layers each have a set
 * of strategy categories.
 *
 * A category answers one question (e.g. 'mentor persona', 'document format', 'execution
 * discipline') and may hold several selectable strategies; at runtime only the currently
 * selected strategy in each category is injected. Here we only modify AgentProfile — no
 * runtime injection happens here; injection takes place in agentPrompt (role) and the work
 * manager (work).
 */

import { useMemo, useState } from 'react'
import { Check, Pencil, Plus, Trash2 } from 'lucide-react'
import type {
  AgentStrategyClass,
  AgentStrategyLayer,
  AgentStrategyOption,
  AgentStrategySet,
} from '../../../../agent/strategy'
import { t } from '../../../../i18n'

interface Props {
  strategies?: AgentStrategySet
  onChange: (strategies: AgentStrategySet) => void
}

const emptySet = (): AgentStrategySet => ({ role: [], work: [] })
const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`
const clean = (value: string) => value.trim()

interface ClassDraft {
  label: string
  description: string
  firstLabel: string
  firstInstruction: string
}

interface OptionDraft {
  classId: string
  optionId?: string
  label: string
  short: string
  description: string
  instruction: string
}

export function StrategyTab({ strategies, onChange }: Props) {
  const [layer, setLayer] = useState<AgentStrategyLayer>('role')
  const set = strategies ?? emptySet()
  const classes = set[layer]
  const [classDraft, setClassDraft] = useState<ClassDraft | null>(null)
  const [editingClassId, setEditingClassId] = useState<string | null>(null)
  const [optionDraft, setOptionDraft] = useState<OptionDraft | null>(null)

  const layerLabel = layer === 'role' ? t('Role-layer strategies') : t('Work-layer strategies')
  const total = useMemo(() => set.role.length + set.work.length, [set])

  const writeLayer = (next: AgentStrategyClass[]) => {
    onChange({ ...set, [layer]: next })
  }

  const patchClass = (id: string, patch: Partial<AgentStrategyClass>) => {
    writeLayer(classes.map((cls) => (cls.id === id ? { ...cls, ...patch } : cls)))
  }

  const addClass = () => {
    const label = clean(classDraft?.label ?? '')
    const instruction = clean(classDraft?.firstInstruction ?? '')
    if (!label || !instruction) return
    const option: AgentStrategyOption = {
      id: newId('opt'),
      label: clean(classDraft?.firstLabel ?? '') || t('Default strategy'),
      instruction,
    }
    writeLayer([
      ...classes,
      {
        id: newId('class'),
        label,
        ...(clean(classDraft?.description ?? '') ? { description: clean(classDraft!.description) } : {}),
        options: [option],
        selected: option.id,
      },
    ])
    setClassDraft(null)
  }

  const saveClassEdit = (cls: AgentStrategyClass) => {
    const label = clean(classDraft?.label ?? '')
    if (!label) return
    patchClass(cls.id, {
      label,
      description: clean(classDraft?.description ?? '') || undefined,
    })
    setEditingClassId(null)
    setClassDraft(null)
  }

  const deleteClass = (cls: AgentStrategyClass) => {
    if (!window.confirm(t('Delete strategy class “{0}” and all its strategies?', t(cls.label)))) return
    writeLayer(classes.filter((c) => c.id !== cls.id))
  }

  const startOption = (classId: string, option?: AgentStrategyOption) => {
    setOptionDraft({
      classId,
      optionId: option?.id,
      label: option?.label ?? '',
      short: option?.short ?? '',
      description: option?.description ?? '',
      instruction: option?.instruction ?? '',
    })
  }

  const saveOption = () => {
    if (!optionDraft) return
    const label = clean(optionDraft.label)
    const instruction = clean(optionDraft.instruction)
    if (!label || !instruction) return
    const cls = classes.find((c) => c.id === optionDraft.classId)
    if (!cls) return
    if (optionDraft.optionId) {
      patchClass(cls.id, {
        options: cls.options.map((opt) =>
          opt.id === optionDraft.optionId
            ? {
                ...opt,
                label,
                ...(clean(optionDraft.short) ? { short: clean(optionDraft.short) } : { short: undefined }),
                ...(clean(optionDraft.description)
                  ? { description: clean(optionDraft.description) }
                  : { description: undefined }),
                instruction,
              }
            : opt,
        ),
      })
    } else {
      const option: AgentStrategyOption = {
        id: newId('opt'),
        label,
        ...(clean(optionDraft.short) ? { short: clean(optionDraft.short) } : {}),
        ...(clean(optionDraft.description) ? { description: clean(optionDraft.description) } : {}),
        instruction,
      }
      patchClass(cls.id, { options: [...cls.options, option], selected: option.id })
    }
    setOptionDraft(null)
  }

  const deleteOption = (cls: AgentStrategyClass, option: AgentStrategyOption) => {
    if (cls.options.length <= 1) return
    if (!window.confirm(t('Delete strategy “{0}”?', t(option.label)))) return
    const options = cls.options.filter((o) => o.id !== option.id)
    patchClass(cls.id, {
      options,
      selected: cls.selected === option.id ? options[0].id : cls.selected,
    })
  }

  return (
    <section className="flex flex-col gap-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(['role', 'work'] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => {
                setLayer(item)
                setClassDraft(null)
                setEditingClassId(null)
                setOptionDraft(null)
              }}
              className={
                'rounded-md px-2.5 py-1 text-[12px] transition ' +
                (layer === item ? 'bg-seal/10 font-medium text-seal-deep' : 'text-ink-soft hover:bg-line/50')
              }
            >
              {item === 'role' ? t('Role-layer strategies') : t('Work-layer strategies')}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            setClassDraft({ label: '', description: '', firstLabel: '', firstInstruction: '' })
            setEditingClassId(null)
          }}
          className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-ink-soft transition hover:bg-line/50 hover:text-ink-strong"
        >
          <Plus size={12} />
          <span>{t('New strategy class')}</span>
        </button>
      </div>

      <p className="text-[11.5px] text-ink-faint">
        {layer === 'role'
          ? t('Role-layer strategy enters this agent\'s role system prompt and shapes how it communicates and dispatches.')
          : t('Work-layer strategy is injected when it creates work and shapes how dispatched work executes.')}
      </p>

      {(classDraft || editingClassId) && (
        <div className="flex flex-col gap-2 rounded-md border border-line/70 p-3">
          <input
            autoFocus
            value={classDraft?.label ?? ''}
            onChange={(e) => setClassDraft((d) => (d ? { ...d, label: e.target.value } : d))}
            placeholder={t('Strategy class name, e.g. “Document format”')}
            maxLength={40}
            className="w-full rounded border border-line bg-transparent px-2 py-1 text-[12.5px] outline-none focus:border-seal"
          />
          <input
            value={classDraft?.description ?? ''}
            onChange={(e) => setClassDraft((d) => (d ? { ...d, description: e.target.value } : d))}
            placeholder={t('What this class governs (optional)')}
            maxLength={160}
            className="w-full rounded border border-line bg-transparent px-2 py-1 text-[12px] outline-none focus:border-seal"
          />
          {!editingClassId && (
            <>
              <input
                value={classDraft?.firstLabel ?? ''}
                onChange={(e) => setClassDraft((d) => (d ? { ...d, firstLabel: e.target.value } : d))}
                placeholder={t('First strategy name, e.g. “Pure Markdown”')}
                maxLength={40}
                className="w-full rounded border border-line bg-transparent px-2 py-1 text-[12px] outline-none focus:border-seal"
              />
              <textarea
                value={classDraft?.firstInstruction ?? ''}
                onChange={(e) => setClassDraft((d) => (d ? { ...d, firstInstruction: e.target.value } : d))}
                placeholder={t('The instruction actually injected into the model')}
                rows={4}
                className="w-full resize-y rounded border border-line bg-transparent px-2 py-1 text-[12px] leading-5 outline-none focus:border-seal"
              />
            </>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (editingClassId) {
                  const cls = classes.find((c) => c.id === editingClassId)
                  if (cls) saveClassEdit(cls)
                } else addClass()
              }}
              className="rounded-md bg-seal px-3 py-1 text-[11.5px] text-white transition hover:bg-seal-deep"
            >
              {t('Save')}
            </button>
            <button
              type="button"
              onClick={() => {
                setClassDraft(null)
                setEditingClassId(null)
              }}
              className="rounded-md px-2 py-1 text-[11.5px] text-ink-soft transition hover:bg-line/50"
            >
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}

      {!classes.length && !classDraft && (
        <div className="rounded-md border border-dashed border-line/70 p-6 text-center text-[12px] text-ink-faint">
          {t('No {0} yet — start by adding a strategy class.', layerLabel)}
        </div>
      )}

      {classes.map((cls) => (
        <div key={cls.id} className="flex flex-col gap-2 border-b border-line/50 pb-4 last:border-b-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-ink-strong">{t(cls.label)}</div>
              {cls.description && <div className="mt-0.5 text-[11.5px] text-ink-faint">{t(cls.description)}</div>}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                title={t('Edit strategy class')}
                onClick={() => {
                  setEditingClassId(cls.id)
                  setClassDraft({ label: cls.label, description: cls.description ?? '', firstLabel: '', firstInstruction: '' })
                  setOptionDraft(null)
                }}
                className="rounded p-1 text-ink-faint transition hover:bg-line/50 hover:text-ink"
              >
                <Pencil size={12} />
              </button>
              <button
                type="button"
                title={t('Delete strategy class')}
                onClick={() => deleteClass(cls)}
                className="rounded p-1 text-ink-faint transition hover:bg-line/50 hover:text-danger"
              >
                <Trash2 size={12} />
              </button>
              <button
                type="button"
                onClick={() => startOption(cls.id)}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] text-ink-soft transition hover:bg-line/50 hover:text-ink-strong"
              >
                <Plus size={11} />
                <span>{t('New strategy')}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col">
            {cls.options.map((opt) => {
              const selected = cls.selected === opt.id
              return (
                <div key={opt.id} className="flex items-start gap-2 border-t border-line/40 py-2">
                  <button
                    type="button"
                    title={t('Select this strategy')}
                    onClick={() => patchClass(cls.id, { selected: opt.id })}
                    className={
                      'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition ' +
                      (selected ? 'border-seal bg-seal text-white' : 'border-line-strong text-transparent hover:border-seal')
                    }
                  >
                    <Check size={10} />
                  </button>
                  <button
                    type="button"
                    onClick={() => patchClass(cls.id, { selected: opt.id })}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="text-[12.5px] text-ink-strong">
                      {t(opt.label)}
                      {opt.short && <span className="ml-1 text-[10.5px] text-ink-faint">{t(opt.short)}</span>}
                    </div>
                    {opt.description && <div className="text-[11px] text-ink-faint">{t(opt.description)}</div>}
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      title={t('Edit strategy')}
                      onClick={() => startOption(cls.id, opt)}
                      className="rounded p-1 text-ink-faint transition hover:bg-line/50 hover:text-ink"
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      title={t('Delete strategy')}
                      disabled={cls.options.length <= 1}
                      onClick={() => deleteOption(cls, opt)}
                      className="rounded p-1 text-ink-faint transition hover:bg-line/50 hover:text-danger disabled:opacity-30"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>

          {optionDraft?.classId === cls.id && (
            <div className="flex flex-col gap-2 rounded-md border border-line/70 p-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  autoFocus
                  value={optionDraft.label}
                  onChange={(e) => setOptionDraft({ ...optionDraft, label: e.target.value })}
                  placeholder={t('Strategy name')}
                  maxLength={40}
                  className="rounded border border-line bg-transparent px-2 py-1 text-[12px] outline-none focus:border-seal"
                />
                <input
                  value={optionDraft.short}
                  onChange={(e) => setOptionDraft({ ...optionDraft, short: e.target.value })}
                  placeholder={t('Short name (optional)')}
                  maxLength={40}
                  className="rounded border border-line bg-transparent px-2 py-1 text-[12px] outline-none focus:border-seal"
                />
              </div>
              <input
                value={optionDraft.description}
                onChange={(e) => setOptionDraft({ ...optionDraft, description: e.target.value })}
                placeholder={t('One-line description (optional)')}
                maxLength={160}
                className="rounded border border-line bg-transparent px-2 py-1 text-[12px] outline-none focus:border-seal"
              />
              <textarea
                value={optionDraft.instruction}
                onChange={(e) => setOptionDraft({ ...optionDraft, instruction: e.target.value })}
                placeholder={t('The instruction actually injected into the model')}
                rows={5}
                className="resize-y rounded border border-line bg-transparent px-2 py-1 text-[12px] leading-5 outline-none focus:border-seal"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={saveOption}
                  className="rounded-md bg-seal px-3 py-1 text-[11.5px] text-white transition hover:bg-seal-deep"
                >
                  {t('Save strategy')}
                </button>
                <button
                  type="button"
                  onClick={() => setOptionDraft(null)}
                  className="rounded-md px-2 py-1 text-[11.5px] text-ink-soft transition hover:bg-line/50"
                >
                  {t('Cancel')}
                </button>
              </div>
            </div>
          )}
        </div>
      ))}

      {total > 0 && (
        <p className="text-[11px] text-ink-faint">
          {t('{0} strategy classes. The switch appears in the input only when this agent has a strategy.', total)}
        </p>
      )}
    </section>
  )
}
