/**
 * Prompt orchestration: the agent settings page only lists the public prompt file items already
 * added to the current agent, plus the exclusive prompts attached directly to the Agent entity.
 * Public file bodies are viewed / edited in document tabs; exclusive prompts are edited inline in
 * the settings page and are not persisted as files.
 *
 * - role / work two layers to switch; each layer has its own file order and enablement;
 * - built-in files are read-only and always stay in this layer; order can be adjusted, they can be
 *   disabled, and opening one opens a read-only prompt tab;
 * - public prompts are a candidate library (`users/{uid}/prompts/`): injected only after an
 *   explicit 'add from public prompts' addition to the current layer;
 * - new files are public only; exclusive prompts attach to the Agent entity and can be created /
 *   edited / deleted anytime;
 * - opening an external file goes through a normal local tab; it takes effect next round after save.
 */
import { useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowUp, FilePlus2, FileText, FolderOpen, Lock, Plus, Trash2, X, Eye, EyeOff } from 'lucide-react'
import type { AgentProfileId, AgentPrompt } from '../../../agent/agentProfile'
import { type PromptFileLayer, type PromptFileSettings } from '../../../agent/promptFiles'
import {
  createPromptFile,
  deletePromptFile,
  getExternalPromptFiles,
  subscribePromptFiles,
  type PromptFileScope,
} from '../../../agent/promptFileStore'
import { buildPromptFileSystem, listPromptFiles, type PromptFileItem } from '../../../learn/ai/promptFiles'
import { t } from '../../../i18n'
import { countPromptWords } from '../../../lib/promptWordCount'
import { AgentPromptsSection } from './agentSettings/AgentPromptsSection'

function withLayerOrder(
  settings: PromptFileSettings,
  agentId: AgentProfileId,
  layer: PromptFileLayer,
  ids: string[],
): PromptFileSettings {
  return {
    ...settings,
    order: {
      ...settings.order,
      [agentId]: { ...settings.order?.[agentId], [layer]: ids },
    },
  }
}

function withDisabled(
  settings: PromptFileSettings,
  agentId: AgentProfileId,
  layer: PromptFileLayer,
  ids: string[],
): PromptFileSettings {
  return {
    ...settings,
    disabled: {
      ...settings.disabled,
      [agentId]: { ...settings.disabled?.[agentId], [layer]: ids },
    },
  }
}

function scopeBadge(scope: PromptFileScope | undefined): string {
  return scope === 'agent' ? t('Legacy exclusive') : t('Shared')
}

export function PromptFilesView({
  agentId,
  builtinAgent = agentId,
  settings,
  onChange,
  onOpenFile,
  agentPrompts = [],
  onAgentPromptsChange = () => {},
}: {
  agentId: AgentProfileId
  /** Built-in role reused by external agents; omitting it for built-in agents equals agentId. */
  builtinAgent?: AgentProfileId
  settings: PromptFileSettings
  onChange: (next: PromptFileSettings) => void
  onOpenFile?: (file: PromptFileItem) => void
  /** Exclusive prompts attached to the Agent entity. */
  agentPrompts?: AgentPrompt[]
  onAgentPromptsChange?: (next: AgentPrompt[]) => void
}) {
  const [layer, setLayer] = useState<PromptFileLayer>('role')
  const [creating, setCreating] = useState(false)
  const [picking, setPicking] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // prompts/ is held by the store; the list refreshes after a file is saved / deleted / renamed externally.
  const external = useSyncExternalStore(subscribePromptFiles, getExternalPromptFiles, getExternalPromptFiles)

  const allFiles = listPromptFiles(agentId, layer, settings, agentPrompts, builtinAgent)
  // Exclusive prompts are edited in a separate block, not mixed into the file order table.
  const files = allFiles.filter((file) => !file.inline)
  const disabled = settings.disabled?.[agentId]?.[layer] ?? []
  const selectedIds = new Set(files.map((file) => file.id))
  const preview = buildPromptFileSystem(agentId, layer, settings, agentPrompts, builtinAgent)
  const available = external.filter(
    (file) => file.scope === 'common' && !selectedIds.has(file.id),
  )

  const commitOrder = (next: PromptFileItem[]) => {
    onChange(withLayerOrder(settings, agentId, layer, next.map((file) => file.id)))
  }

  const move = (id: string, delta: -1 | 1) => {
    const idx = files.findIndex((file) => file.id === id)
    const next = idx + delta
    if (idx < 0 || next < 0 || next >= files.length) return
    if (files[idx]?.pinned) return
    // Nothing may jump ahead of the pinned base segment; moves happen only within the non-pinned region.
    if (files[next]?.pinned) return
    const ordered = [...files]
    const [row] = ordered.splice(idx, 1)
    if (!row) return
    ordered.splice(next, 0, row)
    commitOrder(ordered)
  }

  const toggle = (id: string) => {
    if (files.find((file) => file.id === id)?.pinned) return
    const next = disabled.includes(id) ? disabled.filter((x) => x !== id) : [...disabled, id]
    onChange(withDisabled(settings, agentId, layer, next))
  }

  const addFile = (file: PromptFileItem) => {
    commitOrder([...files, file])
    setPicking(false)
  }

  const removeSelected = (file: PromptFileItem) => {
    commitOrder(files.filter((row) => row.id !== file.id))
  }

  const removeFile = async (file: PromptFileItem) => {
    if (!file.relPath) return
    await deletePromptFile({ relPath: file.relPath })
  }

  const createFile = async () => {
    const name = draftName.trim()
    if (!name || busy) return
    setBusy(true)
    setError('')
    const created = await createPromptFile(name, { scope: 'common' })
    setBusy(false)
    if (!created) {
      setError(t('Failed to create shared prompt; try again'))
      return
    }
    setDraftName('')
    setCreating(false)
    const item: PromptFileItem = {
      id: created.id,
      name: created.name,
      layer,
      builtin: false,
      fileName: created.fileName,
      relPath: created.relPath,
      scope: created.scope,
      ...(created.agentId ? { agentId: created.agentId } : {}),
      order: files.length + 1,
      enabled: true,
      content: created.content,
    }
    // Only persists and opens the file; to inject into the current agent it still must be explicitly selected in 'add from public prompts'.
    onOpenFile?.(item)
  }

  const createWithKeyboard = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') void createFile()
    if (e.key === 'Escape') setCreating(false)
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-1">
        {(['role', 'work'] as const).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setLayer(item)}
            className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition ${
              layer === item
                ? 'bg-ink-strong text-paper'
                : 'bg-line/40 text-ink-soft hover:bg-line/60'
            }`}
          >
            {item === 'role' ? t('role layer') : t('Work layer')}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setPicking((v) => !v)
            setCreating(false)
            setError('')
          }}
          className="ml-auto inline-flex items-center gap-1 rounded-md border border-line/70 px-2 py-1 text-[12px] text-ink-soft hover:bg-line/35"
        >
          <FolderOpen size={13} />
          {t('Add from shared prompts')}
        </button>
        <button
          type="button"
          onClick={() => {
            setCreating((v) => !v)
            setPicking(false)
            setError('')
          }}
          className="inline-flex items-center gap-1 rounded-md border border-line/70 px-2 py-1 text-[12px] text-ink-soft hover:bg-line/35"
        >
          <FilePlus2 size={13} />
          {t('New shared prompt')}
        </button>
      </div>

      <AgentPromptsSection
        key={layer}
        layer={layer}
        prompts={agentPrompts}
        onChange={onAgentPromptsChange}
      />

      {picking && (
        <div className="flex flex-col gap-1.5 rounded-lg border border-line/70 bg-paper-deep/30 p-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-ink-soft">{t('Shared prompts')}</span>
            <button type="button" onClick={() => setPicking(false)} className="rounded p-0.5 text-ink-faint hover:bg-line/35">
              <X size={13} />
            </button>
          </div>
          {available.length === 0 ? (
            <p className="px-1 py-1.5 text-[11.5px] text-ink-faint">{t('No shared prompts to add')}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {available.map((file) => (
                <li key={file.id}>
                  <button
                    type="button"
                    onClick={() =>
                      addFile({
                        id: file.id,
                        name: file.name,
                        layer,
                        builtin: false,
                        fileName: file.fileName,
                        relPath: file.relPath,
                        scope: file.scope,
                        order: files.length + 1,
                        enabled: true,
                        content: file.content,
                      })
                    }
                    className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left transition hover:bg-line/30"
                  >
                    <FileText size={12} className="shrink-0 text-ink-faint" />
                    <span className="min-w-0 flex-1 truncate text-[12px] text-ink-strong">{file.name}</span>
                    <span className="shrink-0 rounded bg-line/55 px-1.5 py-px text-[10px] text-ink-faint">
                      {scopeBadge(file.scope)}
                    </span>
                    <Plus size={13} className="shrink-0 text-ink-soft" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {creating && (
        <div className="flex flex-col gap-2 rounded-lg border border-line/70 bg-paper-deep/30 p-2.5">
          <span className="text-[11px] font-semibold text-ink-soft">{t('New shared prompt')}</span>
          <input
            autoFocus
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={createWithKeyboard}
            placeholder={t('Prompt name, e.g. "Question review checklist"')}
            className="rounded-md border border-line/70 bg-paper px-2 py-1.5 text-[12px] text-ink-strong outline-none focus:border-line-strong"
          />
          {error && <p className="text-[11px] text-rose-500">{error}</p>}
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="rounded-md px-2 py-1 text-[11px] text-ink-faint hover:bg-line/35"
            >
              {t('Cancel')}
            </button>
            <button
              type="button"
              onClick={() => void createFile()}
              disabled={!draftName.trim() || busy}
              className="rounded-md bg-ink-strong px-2.5 py-1 text-[11px] font-medium text-paper disabled:opacity-40"
            >
              {busy ? t('Creating…') : t('Create and open')}
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <span className="text-[11.5px] font-semibold text-ink-strong">{t('Shared prompt files')}</span>
        <span className="text-[10.5px] text-ink-faint">{t('Injected into this layer in order')}</span>
      </div>
      <ul className="flex flex-col divide-y divide-line/50 rounded-lg border border-line/70 bg-paper-deep/30">
        {files.map((file, idx) => (
          <li
            key={file.id}
            role="button"
            tabIndex={0}
            onClick={() => onOpenFile?.(file)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onOpenFile?.(file)
              }
            }}
            className="group flex cursor-pointer items-center gap-1.5 px-2.5 py-2 transition hover:bg-line/25"
          >
            <span className="w-4 shrink-0 text-right text-[10px] tabular-nums text-ink-faint">
              {idx + 1}
            </span>
            {file.builtin ? (
              <Lock size={12} className="shrink-0 text-ink-faint" />
            ) : (
              <FileText size={12} className="shrink-0 text-ink-faint" />
            )}
            <span
              className={`min-w-0 flex-1 truncate text-[12px] font-medium ${
                file.enabled ? 'text-ink-strong' : 'text-ink-faint line-through'
              }`}
            >
              {file.builtin ? t(file.name) : file.name}
            </span>
            <span className="inline-flex shrink-0 items-center rounded bg-line/55 px-1.5 py-px text-[10px] text-ink-faint">
              {file.pinned ? t('Base · pinned') : file.builtin ? t('Built-in') : scopeBadge(file.scope)}
            </span>
            <span
              data-prompt-file-words
              className="shrink-0 whitespace-nowrap text-[10.5px] tabular-nums text-ink-faint"
              title={t('Word count of this prompt')}
            >
              {t('{0} words', countPromptWords(file.content))}
            </span>
            {!file.pinned && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    move(file.id, -1)
                  }}
                  disabled={idx === 0}
                  className="rounded p-0.5 text-ink-faint hover:bg-line/40 disabled:opacity-25"
                  title={t('Move up')}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    move(file.id, 1)
                  }}
                  disabled={idx === files.length - 1}
                  className="rounded p-0.5 text-ink-faint hover:bg-line/40 disabled:opacity-25"
                  title={t('Move down')}
                >
                  <ArrowDown size={13} />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    toggle(file.id)
                  }}
                  className={`rounded p-0.5 hover:bg-line/40 ${file.enabled ? 'text-ink-soft' : 'text-ink-faint'}`}
                  title={file.enabled ? t('Disable') : t('Enable')}
                >
                  {file.enabled ? <Eye size={13} /> : <EyeOff size={13} />}
                </button>
              </>
            )}
            {!file.builtin && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  removeSelected(file)
                }}
                className="rounded p-0.5 text-ink-faint hover:bg-line/40"
                title={t('Remove from current prompts')}
              >
                <X size={13} />
              </button>
            )}
            {!file.builtin && file.relPath && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  void removeFile(file)
                }}
                className="rounded p-0.5 text-ink-faint hover:bg-rose-500/10 hover:text-rose-500"
                title={t('Delete file')}
              >
                <Trash2 size={13} />
              </button>
            )}
          </li>
        ))}
      </ul>

      {/* Below the list: the whole prompt actually assembled at runtime — order, enabled state and blank lines match the next injection. */}
      <div
        data-prompt-preview
        aria-label={t('Assembled prompt preview')}
        className="mt-3 rounded-lg border border-line/70 bg-paper-deep/30 px-2.5 py-2"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <FileText size={12} className="shrink-0 text-seal/75" />
          <span className="text-[11.5px] font-medium text-ink-strong">{t('Assembled prompt preview')}</span>
          <span className="ml-auto shrink-0 text-[10.5px] tabular-nums text-ink-faint">
            {t('{0} words', countPromptWords(preview))}
          </span>
        </div>
        <pre className="mt-2 max-h-[420px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-paper px-3 py-2.5 font-mono text-[11px] leading-relaxed text-ink-soft">
          {preview.trim() ? preview : t('No enabled prompts in this layer yet.')}
        </pre>
      </div>
    </div>
  )
}
