/**
 * Single-agent settings · MCP page: edit this agent's own `agents/{id}/mcp.json`.
 *
 * Storage shape decided by the user on 2026-12-03: **no longer attached to the profile**;
 * instead one json file per agent — so users can edit it directly in an external editor,
 * other scripts can generate it, and it can be found along the pathlist's `mcp` path. This
 * page is only a visual editor for that file: every change persists (`saveMcpConfig`), then
 * the file is the source for refilling the form.
 *
 * Connection state is not stored: connections are created on demand and reused per config by
 * the main process (see electron/base/mcp.ts). Secrets (env / headers) stay on this machine;
 * they are not visible in the sandbox layer's `api.mcp.servers()` response.
 */
import { useEffect, useRef, useState } from 'react'
import { Plus, Server, Trash2 } from 'lucide-react'
import type { AgentProfileId } from '../../../../agent/agentProfile'
import { agentMcpConfigPathOf } from '../../../../agent/agentPaths'
import { reloadMcpConfig, saveMcpConfig } from '../../../../agent/mcpConfig'
import { userAbsPath } from '../../../../lib/storage'
import type { McpServerConfig, McpTransportKind } from '../../../../../shared/ipc/mcp'
import { t } from '../../../../i18n'
import { EmptyHint, SectionHead, selectClass } from './shared'

const inputClass =
  'min-w-0 flex-1 rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink-strong outline-none transition placeholder:text-ink-faint hover:border-line-strong focus:border-seal/60'

/** One `KEY=VALUE` per line ↔ Record; blank lines and lines without `=` are dropped (no guessing) */
function parsePairs(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    if (!key) continue
    out[key] = line.slice(eq + 1).trim()
  }
  return out
}

function pairsText(pairs?: Record<string, string>): string {
  return Object.entries(pairs ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')
}

function newServer(): McpServerConfig {
  // The id must be unique and stable: it is the first addressing argument of `mcp.call`, and renaming must not change the id
  return {
    id: `mcp-${Date.now().toString(36)}`,
    name: t('New MCP server'),
    enabled: true,
    transport: 'stdio',
    // Pre-fill npx: persistence normalization requires stdio to have a command; a new entry with an empty command is dropped as an empty shell
    command: 'npx',
    args: [],
  }
}

export function McpTab({
  agentId,
  onToast,
}: {
  agentId: AgentProfileId
  onToast?: (msg: string) => void
}) {
  const [servers, setServers] = useState<McpServerConfig[]>([])
  /** Which agent's file has been read (null = not read yet). After switching agent, wait for the new file to arrive before persisting */
  const [loadedFor, setLoadedFor] = useState<AgentProfileId | null>(null)

  // Read the file once when opening this page (or switching agent); after persisting, refill from the file as source
  useEffect(() => {
    let alive = true
    void reloadMcpConfig(agentId).then((next) => {
      if (!alive) return
      setServers(next)
      setLoadedFor(agentId)
    })
    return () => {
      alive = false
    }
  }, [agentId])

  const write = (next: McpServerConfig[]) => setServers(next)

  /*
   * Persistence debounce: writing the json on every keystroke is wasteful (and runs normalization).
   * Write after a 400ms pause; on unmount / agent switch, flush the pending write immediately to
   * avoid losing changes.
   */
  const pending = useRef<McpServerConfig[] | null>(null)
  useEffect(() => {
    if (loadedFor !== agentId) return
    pending.current = servers
    const timer = setTimeout(() => {
      const snapshot = pending.current
      if (!snapshot) return
      pending.current = null
      void saveMcpConfig(agentId, snapshot).then((r) => {
        if (!r.ok && r.error) onToast?.(r.error)
        // Normalization may drop empty-shell entries: refill the UI from the file as source (this re-triggers the debounce once, but content is stable)
        else setServers((cur) => (JSON.stringify(cur) === JSON.stringify(r.servers) ? cur : r.servers))
      })
    }, 400)
    return () => {
      clearTimeout(timer)
      const snapshot = pending.current
      if (snapshot) {
        pending.current = null
        void saveMcpConfig(agentId, snapshot)
      }
    }
    // Rearrange the timer only when servers changes; the other deps are so the closure gets this round's agentId / toast
  }, [servers, loadedFor, agentId, onToast])
  const patchOf = (id: string, patch: Partial<McpServerConfig>) =>
    write(servers.map((s) => (s.id === id ? { ...s, ...patch } : s)))

  const filePath = userAbsPath(agentMcpConfigPathOf(agentId)) ?? agentMcpConfigPathOf(agentId)

  return (
    <div className="flex flex-col divide-y divide-line/60">
      <section className="py-4">
        <SectionHead title={t('MCP servers')} />
        <p className="mb-2 text-[11.5px] leading-relaxed text-ink-faint">
          {t(
            'Saved as a JSON manifest in the agent directory and applied immediately. Work sessions get api.mcp (list servers / tools, call tools, read resources, get prompts, ping); the role layer has no such group. The main process creates and reuses connections, closing them after 10 minutes idle.',
          )}
        </p>
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-line/70 bg-paper-deep/40 px-3 py-2">
          <Server size={12} className="shrink-0 text-ink-faint" />
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-soft">{filePath}</span>
        </div>

        {loadedFor === agentId && servers.length === 0 && (
          <EmptyHint>{t('No MCP servers configured yet; without one, api.mcp calls return ok:false.')}</EmptyHint>
        )}

        <div className="flex flex-col gap-2.5">
          {servers.map((server) => (
            <div key={server.id} className="rounded-xl border border-line bg-card/60 px-3 py-2.5">
              <div className="mb-2 flex items-center gap-2">
                <Server size={13} className="shrink-0 text-ink-faint" />
                <input
                  value={server.name ?? ''}
                  onChange={(e) => patchOf(server.id, { name: e.target.value })}
                  placeholder={t('Display name')}
                  className={inputClass}
                />
                <select
                  value={server.transport}
                  onChange={(e) => {
                    const transport = e.target.value as McpTransportKind
                    // When switching to http, fill in a placeholder URL: normalization requires http to have an address,
                    // otherwise this entry is dropped as an empty shell on the next file read.
                    patchOf(server.id, transport === 'http' ? { transport, url: server.url || 'http://' } : { transport })
                  }}
                  className={selectClass}
                >
                  <option value="stdio">stdio</option>
                  <option value="http">http</option>
                </select>
                <label className="flex shrink-0 items-center gap-1 text-[11.5px] text-ink-soft">
                  <input
                    type="checkbox"
                    checked={server.enabled !== false}
                    onChange={(e) => patchOf(server.id, { enabled: e.target.checked })}
                  />
                  {t('Enable')}
                </label>
                <button
                  type="button"
                  title={t('Remove this server')}
                  onClick={() => write(servers.filter((s) => s.id !== server.id))}
                  className="shrink-0 rounded-lg p-1 text-ink-faint transition hover:text-seal-deep"
                >
                  <Trash2 size={13} />
                </button>
              </div>

              {server.transport === 'stdio' ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="w-12 shrink-0 text-[11.5px] text-ink-soft">{t('Command')}</span>
                    <input
                      value={server.command ?? ''}
                      onChange={(e) => patchOf(server.id, { command: e.target.value })}
                      placeholder="npx"
                      className={inputClass}
                    />
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-12 shrink-0 pt-1.5 text-[11.5px] text-ink-soft">{t('Parameters')}</span>
                    <textarea
                      value={(server.args ?? []).join('\n')}
                      onChange={(e) =>
                        patchOf(server.id, { args: e.target.value.split('\n').filter((line) => line.trim()) })
                      }
                      placeholder={t('One argument per line')}
                      rows={3}
                      className={inputClass + ' resize-y font-mono text-[11.5px]'}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="w-12 shrink-0 text-[11.5px] text-ink-soft">URL</span>
                  <input
                    value={server.url ?? ''}
                    onChange={(e) => patchOf(server.id, { url: e.target.value })}
                    placeholder="https://example.com/mcp"
                    className={inputClass}
                  />
                </div>
              )}

              <div className="mt-1.5 flex items-start gap-2">
                <span className="w-12 shrink-0 pt-1.5 text-[11.5px] text-ink-soft">
                  {server.transport === 'stdio' ? t('Environment variables') : t('Headers')}
                </span>
                <textarea
                  value={pairsText(server.transport === 'stdio' ? server.env : server.headers)}
                  onChange={(e) => {
                    const pairs = parsePairs(e.target.value)
                    patchOf(server.id, server.transport === 'stdio' ? { env: pairs } : { headers: pairs })
                  }}
                  placeholder={server.transport === 'stdio' ? 'KEY=VALUE' : 'Authorization=Bearer …'}
                  rows={2}
                  className={inputClass + ' resize-y font-mono text-[11.5px]'}
                />
              </div>
              <p className="mt-1.5 text-[11px] text-ink-faint">
                {t('id')}: <span className="font-mono text-ink-soft">{server.id}</span>
                {t('(api.mcp addresses servers by id; do not edit it)')}
              </p>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => write([...servers, newServer()])}
          className="mt-3 flex items-center gap-1 rounded-lg border border-line bg-card px-2.5 py-1.5 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink"
        >
          <Plus size={12} />
          <span>{t('Add server')}</span>
        </button>
      </section>
    </div>
  )
}
