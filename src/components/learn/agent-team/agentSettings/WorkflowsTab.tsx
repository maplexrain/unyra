/**
 * Workflows tab: workflows are attached to the current Agent entity, no longer a global table
 * plus reference claim.
 *
 * - The built-in rule set is determined by the base role and is read-only;
 * - Custom workflows are written directly to `AgentProfile.workflowDefs` and can be created /
 *   edited / deleted;
 * - After saving the entity reloads, the dispatcher index rebuilds, and external triggers can
 *   find this Agent directly.
 */
import { useState } from 'react'
import { ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from 'lucide-react'
import { t } from '../../../../i18n'
import { baseVoiceOfAgent, isBuiltinAgentId, type AgentProfile } from '../../../../agent/agentProfile'
import type { AgentSettings } from '../../../../agent/settings'
import { builtinWorkflowsOfVoice, ownWorkflowsOfAgent } from '../../../../agent/workflow/registry'
import { localizeWorkflowForDisplay } from '../../../../agent/workflow/display'
import type { WorkflowDefinition } from '../../../../agent/workflow/types'
import { EmptyHint, SectionHead } from './shared'
import { WorkflowEditor, draftOfWorkflow, workflowOfDraft, type WorkflowDraft } from './WorkflowEditor'

function WorkflowDetail({ wf }: { wf: WorkflowDefinition }) {
  return (
    <div className="flex flex-col gap-3 border-t border-line/50 bg-paper/50 px-4 py-3">
      {wf.description && <p className="text-[11.5px] leading-relaxed text-ink-soft">{wf.description}</p>}
      <div className="flex flex-col gap-1">
        <span className="text-[10.5px] font-semibold text-ink-faint">{t('参数')}</span>
        {wf.params.length === 0 ? (
          <span className="text-[11px] text-ink-faint">{t('无参数')}</span>
        ) : (
          <ul className="flex flex-col gap-1">
            {wf.params.map((p) => (
              <li key={p.name} className="flex items-baseline gap-2">
                <code className="shrink-0 rounded bg-line/60 px-1.5 py-px text-[10.5px] text-ink-strong">
                  {`{{${p.name}}}`}
                </code>
                <span className="text-[11px] leading-relaxed text-ink-soft">{p.description}</span>
                {p.defaultFrom === 'profile.language' ? (
                  <span className="text-[10.5px] text-ink-faint">{t('默认跟随用户画像')}</span>
                ) : (
                  p.default !== undefined && (
                    <span className="text-[10.5px] text-ink-faint">{t('默认 {0}', String(p.default))}</span>
                  )
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-[10.5px] font-semibold text-ink-faint">{t('todo 模板')}</span>
        <ol className="flex flex-col gap-1">
          {wf.todoList.map((line, index) => (
            <li key={index} className="flex items-baseline gap-2">
              <span className="shrink-0 text-[10px] text-ink-faint">{index + 1}.</span>
              <code className="text-[11px] leading-relaxed text-ink-soft">{line}</code>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

export function WorkflowsTab({
  agentId,
  profile,
  settings,
  onChange,
}: {
  agentId: string
  profile: AgentProfile
  settings: AgentSettings
  onChange: (patch: Partial<AgentProfile>) => void
}) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id: string | null; draft: WorkflowDraft } | null>(null)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const baseVoice = baseVoiceOfAgent(agentId, profile)
  // External agents do not inherit the base role's built-in workflows: their list starts empty and shows only what they added
  const builtin = !isBuiltinAgentId(agentId) ? [] : builtinWorkflowsOfVoice(baseVoice)
  const own = ownWorkflowsOfAgent(settings, agentId)
  const builtinIds = builtin.map((w) => w.id)

  const persist = (next: WorkflowDefinition[]): void => {
    onChange({ workflowDefs: next.length ? next : undefined })
  }

  const saveDraft = (): void => {
    if (!editing) return
    const parsed = workflowOfDraft(editing.draft)
    if (!parsed || builtinIds.includes(parsed.id)) return
    if (editing.id) {
      persist(own.map((w) => (w.id === editing.id ? parsed : w)))
    } else {
      persist([...own.filter((w) => w.id !== parsed.id), parsed])
    }
    setEditing(null)
    setExpanded(parsed.id)
  }

  const removeWorkflow = (id: string): void => {
    persist(own.filter((w) => w.id !== id))
    setPendingDelete(null)
    if (expanded === id) setExpanded(null)
  }

  const startCreate = (): void => {
    const used = new Set([...builtinIds, ...own.map((w) => w.id)])
    let id = 'custom-workflow'
    let seq = 2
    while (used.has(id)) id = `custom-workflow-${seq++}`
    setEditing({ id: null, draft: { ...draftOfWorkflow(), id, name: t('自定义工作流') } })
  }

  const renderRow = (wf: WorkflowDefinition, kind: 'builtin' | 'own') => {
    const open = expanded === wf.id
    const view = kind === 'builtin' ? localizeWorkflowForDisplay(wf) : wf
    return (
      <li key={kind + ':' + wf.id} data-workflow-id={wf.id}>
        <div className="flex w-full items-center gap-2 px-3 py-2">
          <button
            type="button"
            onClick={() => setExpanded(open ? null : wf.id)}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            {open ? (
              <ChevronUp size={13} className="shrink-0 text-ink-faint" />
            ) : (
              <ChevronDown size={13} className="shrink-0 text-ink-faint" />
            )}
            <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink-strong">{view.name}</span>
          </button>
          <span
            className={
              'shrink-0 rounded px-1.5 py-px text-[10px] font-medium ' +
              (kind === 'builtin'
                ? 'bg-line/60 text-ink-faint'
                : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400')
            }
          >
            {kind === 'builtin' ? t('内置') : t('自定义')}
          </span>
          {kind === 'own' && (
            <>
              <button
                type="button"
                title={t('编辑工作流')}
                onClick={() => setEditing({ id: wf.id, draft: draftOfWorkflow(wf) })}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-ink"
              >
                <Pencil size={11} />
              </button>
              <button
                type="button"
                title={t('删除工作流')}
                onClick={() => setPendingDelete(pendingDelete === wf.id ? null : wf.id)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-warn/10 hover:text-warn"
              >
                <Trash2 size={11} />
              </button>
            </>
          )}
          <code className="hidden shrink-0 text-[10px] text-ink-faint sm:inline">{wf.id}</code>
        </div>
        {pendingDelete === wf.id && (
          <div className="flex items-center gap-2 border-t border-warn/20 bg-warn/[0.04] px-3 py-2 text-[11px] text-warn">
            <span className="flex-1">{t('删除后无法恢复，确认删除「{0}」？', view.name)}</span>
            <button
              type="button"
              onClick={() => removeWorkflow(wf.id)}
              className="rounded-md border border-warn/40 px-2 py-0.5 font-medium text-warn transition hover:bg-warn/10"
            >
              {t('删除')}
            </button>
            <button
              type="button"
              onClick={() => setPendingDelete(null)}
              className="rounded-md border border-line px-2 py-0.5 text-ink-soft transition hover:bg-line/40"
            >
              {t('取消')}
            </button>
          </div>
        )}
        {open && <WorkflowDetail wf={view} />}
      </li>
    )
  }

  return (
    <section className="py-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <SectionHead title={t('工作流')} />
        </div>
        <button
          type="button"
          data-workflow-create
          onClick={startCreate}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
        >
          <Plus size={11} />
          {t('创建工作流')}
        </button>
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-faint">
        <span className="rounded-full bg-seal/10 px-2 py-0.5 font-medium text-seal-deep">
          {t('内置 {0} 条 · 自定义 {1} 条', String(builtin.length), String(own.length))}
        </span>
        <span>{t('自定义工作流随 Agent 实体保存，载入后自动登记到内容分发器。')}</span>
      </div>

      {editing && (
        <div className="mb-3">
          <WorkflowEditor
            draft={editing.draft}
            builtinIds={builtinIds}
            onChange={(draft) => setEditing({ id: editing.id, draft })}
            onSave={saveDraft}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}

      {builtin.length === 0 && own.length === 0 ? (
        <EmptyHint>{t('当前 Agent 还没有工作流，点右上角创建一个。')}</EmptyHint>
      ) : (
        <>
          <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-faint">
            {t('自定义')}
          </div>
          {own.length === 0 ? (
            <EmptyHint>{t('还没有自定义工作流。')}</EmptyHint>
          ) : (
            <ul className="mb-4 flex flex-col divide-y divide-line/50 overflow-hidden rounded-lg border border-line/70 bg-paper-deep/30">
              {own.map((wf) => renderRow(wf, 'own'))}
            </ul>
          )}
          <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-faint">
            {t('内置规程面')}
          </div>
          <ul className="flex flex-col divide-y divide-line/50 overflow-hidden rounded-lg border border-line/70 bg-paper-deep/30">
            {builtin.map((wf) => renderRow(wf, 'builtin'))}
          </ul>
        </>
      )}
    </section>
  )
}
