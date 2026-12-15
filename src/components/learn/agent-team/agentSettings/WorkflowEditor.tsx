/**
 * Custom workflow editor: fill in id / name / description, parameters and the todo
 * template. It only produces a WorkflowDefinition; the save action writes it back to
 * AgentProfile.workflowDefs in WorkflowsTab.
 */
import { Plus, Save, Trash2, X } from 'lucide-react'
import type { WorkflowDefinition, WorkflowParam } from '../../../../agent/workflow/types'
import { normalizeWorkflowDefinition } from '../../../../agent/workflow/types'
import { t } from '../../../../i18n'
import { selectClass } from './shared'

const inputClass =
  'min-w-0 rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink-strong outline-none transition placeholder:text-ink-faint hover:border-line-strong focus:border-seal/60'

export interface WorkflowDraft {
  id: string
  name: string
  description: string
  params: WorkflowParam[]
  todoText: string
}

export function draftOfWorkflow(def?: WorkflowDefinition | null): WorkflowDraft {
  return {
    id: def?.id ?? '',
    name: def?.name ?? '',
    description: def?.description ?? '',
    params: def?.params.map((p) => ({ ...p })) ?? [],
    todoText: def?.todoList.join('\n') ?? '',
  }
}

export function workflowOfDraft(draft: WorkflowDraft): WorkflowDefinition | null {
  return normalizeWorkflowDefinition({
    id: draft.id,
    name: draft.name,
    description: draft.description,
    params: draft.params,
    todoList: draft.todoText.split('\n').map((line) => line.trim()).filter(Boolean),
  })
}

export function WorkflowEditor({
  draft,
  builtinIds,
  onChange,
  onSave,
  onCancel,
}: {
  draft: WorkflowDraft
  /** An id already taken by a built-in facet: custom workflows may not override built-in procedures */
  builtinIds: readonly string[]
  onChange: (next: WorkflowDraft) => void
  onSave: () => void
  onCancel: () => void
}) {
  const parsed = workflowOfDraft(draft)
  const idConflict = Boolean(draft.id.trim() && builtinIds.includes(draft.id.trim()))
  const canSave = Boolean(parsed) && !idConflict

  const patchParam = (index: number, patch: Partial<WorkflowParam>): void => {
    onChange({
      ...draft,
      params: draft.params.map((p, i) => (i === index ? { ...p, ...patch } : p)),
    })
  }

  return (
    <div data-workflow-editor className="flex flex-col gap-3 rounded-lg border border-seal/25 bg-seal/[0.025] p-3">
      <div className="grid gap-2 sm:grid-cols-[180px_1fr]">
        <label className="flex flex-col gap-1">
          <span className="text-[10.5px] font-medium text-ink-faint">{t('工作流 id')}</span>
          <input
            value={draft.id}
            onChange={(e) => onChange({ ...draft, id: e.target.value })}
            placeholder="daily-review"
            className={inputClass}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[10.5px] font-medium text-ink-faint">{t('名称')}</span>
          <input
            value={draft.name}
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
            placeholder={t('例如：每日复盘')}
            className={inputClass}
          />
        </label>
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-[10.5px] font-medium text-ink-faint">{t('说明（什么时候派给 work）')}</span>
        <textarea
          value={draft.description}
          rows={2}
          onChange={(e) => onChange({ ...draft, description: e.target.value })}
          className={inputClass + ' resize-y leading-relaxed'}
        />
      </label>

      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[10.5px] font-medium text-ink-faint">{t('参数')}</span>
          <button
            type="button"
            onClick={() => onChange({ ...draft, params: [...draft.params, { name: '', description: '' }] })}
            className="inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-[10.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
          >
            <Plus size={10} />
            {t('加参数')}
          </button>
        </div>
        {draft.params.length === 0 ? (
          <p className="text-[11px] text-ink-faint">{t('无参数；todo 里可以直接写固定步骤。')}</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {draft.params.map((param, index) => (
              <div key={index} className="grid gap-1.5 sm:grid-cols-[130px_1fr_120px_24px]">
                <input
                  value={param.name}
                  onChange={(e) => patchParam(index, { name: e.target.value })}
                  placeholder="topic"
                  className={inputClass}
                />
                <input
                  value={param.description}
                  onChange={(e) => patchParam(index, { description: e.target.value })}
                  placeholder={t('参数说明')}
                  className={inputClass}
                />
                <input
                  value={param.default === undefined || param.default === null ? '' : String(param.default)}
                  onChange={(e) =>
                    patchParam(index, e.target.value.trim() ? { default: e.target.value } : { default: undefined })
                  }
                  placeholder={t('默认值（可空）')}
                  className={inputClass}
                />
                <button
                  type="button"
                  aria-label={t('删除参数')}
                  onClick={() => onChange({ ...draft, params: draft.params.filter((_, i) => i !== index) })}
                  className="flex items-center justify-center rounded-md text-ink-faint transition hover:bg-line/50 hover:text-warn"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-[10.5px] font-medium text-ink-faint">
          {t('todo 模板（一行一项，可用 {{参数}} 占位）')}
        </span>
        <textarea
          value={draft.todoText}
          rows={5}
          onChange={(e) => onChange({ ...draft, todoText: e.target.value })}
          placeholder={'读取 {{target}} 的当前状态\n完成第一轮整理\n提交结果并回传'}
          className={inputClass + ' resize-y font-mono leading-relaxed'}
        />
      </label>

      {idConflict ? (
        <p className="text-[11px] text-warn">{t('这个 id 属于内置工作流，换一个 id 再保存。')}</p>
      ) : parsed ? null : (
        <p className="text-[11px] text-ink-faint">
          {t('填写合法 id、名称与至少一项 todo 后才能保存。')}
        </p>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
        >
          <X size={11} />
          {t('取消')}
        </button>
        <button
          type="button"
          disabled={!canSave}
          onClick={onSave}
          className={selectClass.replace('min-w-0 ', '') + ' inline-flex items-center gap-1.5 !py-1 !text-[11.5px] disabled:cursor-not-allowed disabled:opacity-50'}
        >
          <Save size={11} />
          {t('保存工作流')}
        </button>
      </div>
    </div>
  )
}
