/**
 * 单智能体设置 · MCP 页：编辑这位 agent 自己的 `agents/{id}/mcp.json`。
 *
 * 存储形态由用户 2026-12-03 定：**不再挂 profile**，而是一个 agent 一份 json 文件——
 * 这样用户能用外部编辑器直接改、别的脚本能生成，也能顺着 pathlist 的 `mcp` 路径找到。
 * 本页只是这份文件的一个可视化编辑器：每次改动即落盘（`saveMcpConfig`），再以文件为准回填。
 *
 * 不存连通状态：连接由主进程按需建、按配置复用（见 electron/base/mcp.ts）。
 * 密钥类（env / headers）留在本机，沙箱层 `api.mcp.servers()` 的回执看不到它们。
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

/** `KEY=VALUE` 每行一条 ↔ Record；空行与没有 `=` 的行丢掉（不猜） */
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
  // id 必须唯一且稳定：它是 `mcp.call` 的第一个寻址参数，重命名不许换 id
  return {
    id: `mcp-${Date.now().toString(36)}`,
    name: t('新 MCP 服务器'),
    enabled: true,
    transport: 'stdio',
    // 预填 npx：落盘规范化要求 stdio 必须有命令，空命令的新条目会被当成空壳丢掉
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
  /** 已经读到**哪个** agent 的文件（null = 还没读到）。换 agent 后要等新文件回来才允许落盘 */
  const [loadedFor, setLoadedFor] = useState<AgentProfileId | null>(null)

  // 打开这一页（或换 agent）就读一次文件；写盘之后再以文件为准回填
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
   * 落盘防抖：输入框每敲一个字都写一次 json 太浪费（还要过规范化）。
   * 停手 400ms 才写；组件卸载/换 agent 时把待写的那次立刻补上，避免丢改动。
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
        // 规范化可能丢掉空壳条目：以文件为准回填界面（会再触发一次防抖，但内容已稳定）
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
    // servers 变了才需要重排定时器；其余依赖是为闭包取到「这次」的 agentId / toast
  }, [servers, loadedFor, agentId, onToast])
  const patchOf = (id: string, patch: Partial<McpServerConfig>) =>
    write(servers.map((s) => (s.id === id ? { ...s, ...patch } : s)))

  const filePath = userAbsPath(agentMcpConfigPathOf(agentId)) ?? agentMcpConfigPathOf(agentId)

  return (
    <div className="flex flex-col divide-y divide-line/60">
      <section className="py-4">
        <SectionHead title={t('MCP 服务器')} />
        <p className="mb-2 text-[11.5px] leading-relaxed text-ink-faint">
          {t(
            '清单存成 agent 目录下的一份 json，改完即生效。work 会话拿到固定 api.mcp（列服务器 / 列工具 / 调工具 / 读资源 / 取提示词 / 探活）；role 层没有这一组。连接由主进程按配置现建并复用，空闲 10 分钟自动关。',
          )}
        </p>
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-line/70 bg-paper-deep/40 px-3 py-2">
          <Server size={12} className="shrink-0 text-ink-faint" />
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-soft">{filePath}</span>
        </div>

        {loadedFor === agentId && servers.length === 0 && (
          <EmptyHint>{t('还没有配置任何 MCP 服务器；没有时 api.mcp 各调用回 ok:false。')}</EmptyHint>
        )}

        <div className="flex flex-col gap-2.5">
          {servers.map((server) => (
            <div key={server.id} className="rounded-xl border border-line bg-card/60 px-3 py-2.5">
              <div className="mb-2 flex items-center gap-2">
                <Server size={13} className="shrink-0 text-ink-faint" />
                <input
                  value={server.name ?? ''}
                  onChange={(e) => patchOf(server.id, { name: e.target.value })}
                  placeholder={t('显示名')}
                  className={inputClass}
                />
                <select
                  value={server.transport}
                  onChange={(e) => {
                    const transport = e.target.value as McpTransportKind
                    // 切到 http 时补一个占位 URL：规范化要求 http 必须有地址，
                    // 否则这一条会在下次读文件时被当成空壳丢掉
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
                  {t('启用')}
                </label>
                <button
                  type="button"
                  title={t('删除这台服务器')}
                  onClick={() => write(servers.filter((s) => s.id !== server.id))}
                  className="shrink-0 rounded-lg p-1 text-ink-faint transition hover:text-seal-deep"
                >
                  <Trash2 size={13} />
                </button>
              </div>

              {server.transport === 'stdio' ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="w-12 shrink-0 text-[11.5px] text-ink-soft">{t('命令')}</span>
                    <input
                      value={server.command ?? ''}
                      onChange={(e) => patchOf(server.id, { command: e.target.value })}
                      placeholder="npx"
                      className={inputClass}
                    />
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="w-12 shrink-0 pt-1.5 text-[11.5px] text-ink-soft">{t('参数')}</span>
                    <textarea
                      value={(server.args ?? []).join('\n')}
                      onChange={(e) =>
                        patchOf(server.id, { args: e.target.value.split('\n').filter((line) => line.trim()) })
                      }
                      placeholder={t('每行一个参数')}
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
                  {server.transport === 'stdio' ? t('环境变量') : t('请求头')}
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
                {t('（api.mcp 用 id 寻址，别删改）')}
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
          <span>{t('添加服务器')}</span>
        </button>
      </section>
    </div>
  )
}
