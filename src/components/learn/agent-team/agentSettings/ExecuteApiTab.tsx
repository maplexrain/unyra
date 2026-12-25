/**
 * Single-Agent settings → Execute API.
 *
 * This page only answers 'which APIs this Agent actually gets on the role / work layers':
 * - Top level uses tabs to switch role layer / work layer;
 * - Each api object (api.work, api.node…) can expand its method list; the api name
 *   always stays at line start;
 * - Each method can further expand signature, description, params / return and examples;
 *   the signature uses the same syntax highlighting as the body.
 *
 * All data is derived from the apiRegistry / agentProfile capability surfaces; no second
 * list is hand-written in the page.
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Code2, Layers, Plus, TerminalSquare, Trash2 } from 'lucide-react'
import {
  FIXED_API_PLANE,
  WORK_FIXED_PLANE,
  apiAdditionsOf,
  variableApiGroupsOf,
  variableWorkGroupsOf,
  type AgentProfile,
  type AgentProfileId,
} from '../../../../agent/agentProfile'
import { exposedGroups, type ApiDoc, type ApiGroupDoc } from '../../../../agent/sandbox/apiRegistry'
import { forgetCodeBlock, hydrateCodeBlocks } from '../../../../lib/codeHighlight'
import { t } from '../../../../i18n'
import { EmptyHint } from './shared'

const DOC_GROUPS = exposedGroups()
const DOC_BY_KEY = new Map(DOC_GROUPS.map((group) => [group.key, group]))
const CORE = DOC_BY_KEY.get('core')

type Layer = 'role' | 'work'

interface MethodEntry {
  key: string
  /** Method name (shown at line start): api.work.status */
  name: string
  /** Full signature: api.work.status(id) */
  signature: string
  summary: string
  doc: ApiDoc
}

interface ApiEntry {
  key: string
  /** api name (shown at line start): api.work / api */
  name: string
  label: string
  summary: string
  /** Groups not on this layer's built-in surface, appended by the user */
  extra?: boolean
  methods: MethodEntry[]
}

function methodEntry(groupKey: string, doc: ApiDoc): MethodEntry {
  return {
    key: `${groupKey}:${doc.name}`,
    name: groupKey === 'core' ? `api.${doc.name}` : `api.${doc.full}`,
    signature: `api.${doc.signature}`,
    summary: doc.summary,
    doc,
  }
}

function groupEntry(group: ApiGroupDoc, names?: ReadonlySet<string>, extra = false): ApiEntry {
  const methods = group.apis
    .filter((api) => !names || names.has(api.name))
    .map((api) => methodEntry(group.key, api))
  return {
    key: group.key,
    name: `api.${group.key}`,
    label: group.label,
    summary: group.intro,
    ...(extra ? { extra: true } : {}),
    methods,
  }
}

function topLevelEntry(names: readonly string[]): ApiEntry {
  const methods = (CORE?.apis ?? [])
    .filter((api) => names.includes(api.name))
    .map((api) => methodEntry('core', api))
  return {
    key: 'core',
    name: 'api',
    label: 'Top-level functions',
    summary: 'Top-level helpers on api (help / see / ask / compact / fetch, etc.) without a group prefix.',
    methods,
  }
}

/** Role surface: fixed groups + non-fixed groups + entity-appended groups; node only holds list/get */
function roleEntries(agentId: AgentProfileId, additions: readonly string[], sharedOnly: boolean): ApiEntry[] {
  const groups = FIXED_API_PLANE.groups
  const topLevel = FIXED_API_PLANE.topLevel
  const entries: ApiEntry[] = [topLevelEntry(['help', ...topLevel])]
  const variable = sharedOnly ? [] : variableApiGroupsOf(agentId)
  const base = new Set<string>([...groups, ...variable])
  const seen = new Set<string>()
  for (const key of [...groups, ...variable, ...additions]) {
    if (seen.has(key)) continue
    seen.add(key)
    const group = DOC_BY_KEY.get(key)
    if (!group) continue
    entries.push(groupEntry(group, key === 'node' ? new Set(['list', 'get']) : undefined, !base.has(key)))
  }
  return entries
}

/** Work surface: work fixed groups + role-derived domain groups + entity-appended groups; external Agents keep only the built-in surface */
function workEntries(agentId: AgentProfileId, additions: readonly string[], sharedOnly: boolean): ApiEntry[] {
  const variable = sharedOnly ? [] : variableWorkGroupsOf(agentId)
  const baseGroups = [...WORK_FIXED_PLANE.groups, ...variable]
  const entries: ApiEntry[] = [topLevelEntry(['help', ...WORK_FIXED_PLANE.topLevel])]
  const seen = new Set<string>()
  for (const key of [...baseGroups, ...additions]) {
    if (seen.has(key)) continue
    seen.add(key)
    const group = DOC_BY_KEY.get(key)
    if (!group) continue
    entries.push(groupEntry(group, undefined, !baseGroups.includes(key)))
  }
  return entries
}

/** Syntax highlighting for signature / examples: reuse the body's async highlight pipeline */
function CodeSnippet({ code, label }: { code: string; label: string }) {
  const ref = useRef<HTMLPreElement>(null)
  useEffect(() => {
    const pre = ref.current
    if (!pre) return
    const el = pre.querySelector('code')
    if (el) forgetCodeBlock(el)
    return hydrateCodeBlocks(pre)
  }, [code])

  return (
    <div className="overflow-hidden rounded-md border border-line/70 bg-[#11151b]">
      <div className="flex items-center gap-1.5 border-b border-white/10 px-3 py-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-white/45">
        <TerminalSquare size={11} />
        {label}
      </div>
      <pre ref={ref} className="overflow-x-auto px-3 py-2.5 text-[11.5px] leading-relaxed text-[#dfe7ee]">
        <code className="language-ts">{code}</code>
      </pre>
    </div>
  )
}

function MethodDetail({ method }: { method: MethodEntry }) {
  const doc = method.doc
  return (
    <div data-api-method-detail className="mt-1.5 flex flex-col gap-2 rounded-md border border-seal/20 bg-seal/[0.035] p-2.5">
      <CodeSnippet code={method.signature} label={t('Signature')} />
      <p className="whitespace-pre-wrap text-[11.5px] leading-relaxed text-ink">{doc.usage}</p>
      {doc.trap ? (
        <div className="rounded-md border border-warn/25 bg-warn/[0.05] px-2.5 py-1.5 text-[11px] leading-relaxed text-warn">
          {doc.trap}
        </div>
      ) : null}
      {doc.params || doc.returns ? (
        <div className="grid gap-2 md:grid-cols-2">
          {doc.params ? (
            <div className="rounded-md border border-line/60 bg-paper-deep/30 px-2.5 py-1.5">
              <div className="text-[10.5px] font-semibold text-ink-faint">{t('Parameters')}</div>
              <div className="mt-0.5 whitespace-pre-wrap text-[11px] leading-relaxed text-ink-soft">{doc.params}</div>
            </div>
          ) : null}
          {doc.returns ? (
            <div className="rounded-md border border-line/60 bg-paper-deep/30 px-2.5 py-1.5">
              <div className="text-[10.5px] font-semibold text-ink-faint">{t('Returns')}</div>
              <div className="mt-0.5 whitespace-pre-wrap text-[11px] leading-relaxed text-ink-soft">{doc.returns}</div>
            </div>
          ) : null}
        </div>
      ) : null}
      <CodeSnippet code={doc.example} label={t('Example')} />
      {(doc.examples ?? []).map((example, index) => (
        <CodeSnippet key={index} code={example} label={t('Example {0}', String(index + 2))} />
      ))}
    </div>
  )
}

export function ExecuteApiTab({
  agentId,
  builtinAgent = agentId,
  external = false,
  profile,
  onChange,
}: {
  agentId: AgentProfileId
  /**
   * Built-in agents take their capability surface by role; external agents keep only the inherent
   * role / work APIs, and all other capabilities come from the profile's external configuration.
   */
  builtinAgent?: AgentProfileId
  external?: boolean
  profile?: AgentProfile
  onChange?: (patch: Partial<AgentProfile>) => void
}) {
  const [layer, setLayer] = useState<Layer>('role')
  const [openApi, setOpenApi] = useState('core')
  const [openMethod, setOpenMethod] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const additions = apiAdditionsOf(profile, layer)
  const sharedOnly = external
  const entries =
    layer === 'role'
      ? roleEntries(builtinAgent, additions, sharedOnly)
      : workEntries(builtinAgent, additions, sharedOnly)
  const baseKeys = new Set(
    layer === 'role'
      ? [
          ...FIXED_API_PLANE.groups,
          ...(sharedOnly ? [] : variableApiGroupsOf(builtinAgent)),
        ]
      : [...WORK_FIXED_PLANE.groups, ...(sharedOnly ? [] : variableWorkGroupsOf(builtinAgent))],
  )
  const candidates = DOC_GROUPS.filter(
    (group) => group.key !== 'core' && !baseKeys.has(group.key) && !additions.includes(group.key),
  )

  const selectLayer = (next: Layer) => {
    setLayer(next)
    setOpenApi('core')
    setOpenMethod('')
    setPickerOpen(false)
  }

  const updateAdditions = (next: NonNullable<AgentProfile['apiAdditions']>): void => {
    onChange?.({ apiAdditions: next.length ? next : undefined })
  }

  const addGroup = (group: string): void => {
    updateAdditions([
      ...(profile?.apiAdditions ?? []).filter((item) => !(item.layer === layer && item.group === group)),
      { layer, group },
    ])
    setOpenApi(group)
    setPickerOpen(false)
  }

  const removeGroup = (group: string): void => {
    updateAdditions((profile?.apiAdditions ?? []).filter((item) => !(item.layer === layer && item.group === group)))
    setOpenApi('core')
  }

  return (
    <section data-execute-api className="flex flex-col gap-3 py-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-strong">
            <Code2 size={14} className="text-seal/80" />
            {t('Execute API')}
          </h2>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-faint">
            {t('View this agent\'s execution surface by role / work layer. Click an API to expand methods; click a method for its signature and notes.')}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 rounded-lg border border-line/70 bg-paper-deep/40 p-0.5" role="tablist">
          {(['role', 'work'] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={layer === item}
              onClick={() => selectLayer(item)}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11.5px] transition ${
                layer === item
                  ? 'bg-ink-strong font-medium text-paper'
                  : 'text-ink-soft hover:bg-line/40'
              }`}
            >
              <Layers size={11} />
              {item === 'role' ? t('role layer') : t('work layer')}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 rounded-lg border border-line/60 bg-paper-deep/25 px-3 py-2 text-[11px] leading-relaxed text-ink-soft">
          {layer === 'role'
            ? t('The role surface is fixed by architecture: communication, dispatch, memory, and fixed web access; domain execution lives in the work layer. api.node exposes only read-only list / get / search.')
            : t('Work has no persona and does not share the role conversation; it is dispatched by role via work.create / work.send. Only its execution surface is shown here.')}
        </div>
        {onChange && (
          <button
            type="button"
            data-api-add
            disabled={candidates.length === 0}
            onClick={() => setPickerOpen((open) => !open)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus size={11} />
            {t('Add API')}
          </button>
        )}
      </div>

      {pickerOpen && (
        <div data-api-picker className="rounded-lg border border-seal/25 bg-seal/[0.025] p-2.5">
          <p className="mb-2 text-[11px] text-ink-faint">
            {t('Select a globally registered API group not built into the {0} layer; adding it allows all methods for this agent.', layer === 'role' ? 'role' : 'work')}
          </p>
          {candidates.length === 0 ? (
            <p className="text-[11px] text-ink-faint">{t('No more API groups can be added to this layer.')}</p>
          ) : (
            <ul className="flex max-h-56 flex-col gap-1 overflow-auto pr-1">
              {candidates.map((group) => (
                <li key={group.key}>
                  <button
                    type="button"
                    onClick={() => addGroup(group.key)}
                    className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition hover:bg-line/35"
                  >
                    <code className="shrink-0 font-mono text-[11.5px] font-semibold text-ink-strong">{`api.${group.key}`}</code>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11.5px] font-medium text-ink">{t(group.label)}</span>
                      <span className="block truncate text-[10.5px] text-ink-faint">{group.intro}</span>
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-ink-faint">
                      {t('{0} methods', String(group.apis.length))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2">
        {entries.map((entry) => {
          const apiOpen = openApi === entry.key
          return (
            <section
              key={entry.key}
              data-api-entry={entry.name}
              className="overflow-hidden rounded-lg border border-line/70 bg-paper/75"
            >
              <div className="flex items-start">
                <button
                  type="button"
                  onClick={() => {
                    setOpenApi(apiOpen ? '' : entry.key)
                    setOpenMethod('')
                  }}
                  className="flex min-w-0 flex-1 items-start gap-2 px-2.5 py-2 text-left transition hover:bg-line/25"
                >
                  {apiOpen ? (
                    <ChevronDown size={13} className="mt-0.5 shrink-0 text-seal/80" />
                  ) : (
                    <ChevronRight size={13} className="mt-0.5 shrink-0 text-ink-faint" />
                  )}
                  <code className="shrink-0 font-mono text-[12.5px] font-semibold text-ink-strong">{entry.name}</code>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11.5px] font-medium text-ink-strong">{t(entry.label)}</span>
                      {entry.extra && (
                        <span className="rounded bg-emerald-500/10 px-1.5 py-px text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                          {t('Add')}
                        </span>
                      )}
                      <span className="rounded bg-line/55 px-1.5 py-px text-[10px] tabular-nums text-ink-faint">
                        {t('{0} methods', String(entry.methods.length))}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[10.5px] text-ink-faint">{t(entry.summary)}</p>
                  </div>
                </button>
                {entry.extra && onChange && (
                  <button
                    type="button"
                    title={t('Remove this added API')}
                    onClick={() => removeGroup(entry.key)}
                    className="mr-2 mt-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink-faint transition hover:bg-warn/10 hover:text-warn"
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </div>

              {apiOpen ? (
                entry.methods.length > 0 ? (
                  <ul className="border-t border-line/50">
                    {entry.methods.map((method) => {
                      const methodOpen = openMethod === method.key
                      return (
                        <li key={method.key} className="border-b border-line/35 last:border-b-0">
                          <button
                            type="button"
                            onClick={() => setOpenMethod(methodOpen ? '' : method.key)}
                            className={`flex w-full items-start gap-2 px-2.5 py-1.5 pl-7 text-left transition ${
                              methodOpen ? 'bg-seal/[0.04]' : 'hover:bg-line/20'
                            }`}
                          >
                            {methodOpen ? (
                              <ChevronDown size={12} className="mt-0.5 shrink-0 text-seal/80" />
                            ) : (
                              <ChevronRight size={12} className="mt-0.5 shrink-0 text-ink-faint" />
                            )}
                            <code className="shrink-0 font-mono text-[11.5px] text-ink-strong">{method.name}</code>
                            <span className="min-w-0 flex-1 truncate text-[11px] text-ink-soft">{method.summary}</span>
                          </button>
                          {methodOpen ? <div className="px-2.5 pb-2.5 pl-7"><MethodDetail method={method} /></div> : null}
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <div className="border-t border-line/50 px-3 py-2 text-[11px] text-ink-faint">
                    {t('This API has no allowed methods in this layer.')}
                  </div>
                )
              ) : null}
            </section>
          )
        })}
      </div>

      {entries.length === 0 ? <EmptyHint>{t('No APIs to show in this layer.')}</EmptyHint> : null}
    </section>
  )
}
