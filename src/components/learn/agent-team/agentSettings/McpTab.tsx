/**
 * 单智能体设置 · MCP 页：给这位 agent 登记它自己的 MCP 服务器。
 *
 * 存的是 `AgentProfile.mcp`（随 setting.yaml 的 profiles 落盘），**不存连通状态**——
 * 连接由主进程按需建、按配置复用（见 electron/base/mcp.ts），这里只编辑声明。
 *
 * 密钥类（env / headers）留在本机主进程，沙箱层 `api.mcp.servers()` 的回执看不到它们。
 */
import { Plus, Server, Trash2 } from 'lucide-react'
import type { AgentProfile } from '../../../../agent/agentProfile'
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
    //（用户点「添加」后看到条目不消失，再自己改命令/参数）
    command: 'npx',
    args: [],
  }
}

export function McpTab({
  profile,
  onChange,
}: {
  profile: AgentProfile
  onChange: (patch: Partial<AgentProfile>) => void
}) {
  const servers = profile.mcp ?? []
  const write = (next: McpServerConfig[]) => onChange({ mcp: next.length ? next : undefined })
  const patchOf = (id: string, patch: Partial<McpServerConfig>) =>
    write(servers.map((s) => (s.id === id ? { ...s, ...patch } : s)))

  return (
    <div className="flex flex-col divide-y divide-line/60">
      <section className="py-4">
        <SectionHead title={t('MCP 服务器')} />
        <p className="mb-3 text-[11.5px] leading-relaxed text-ink-faint">
          {t(
            '只登记这位智能体的服务器清单。work 会话拿到固定 api.mcp（列服务器 / 列工具 / 调工具 / 读资源 / 取提示词 / 探活）；role 层没有这一组。连接由主进程按配置现建并复用，空闲 10 分钟自动关。',
          )}
        </p>

        {servers.length === 0 && <EmptyHint>{t('还没有登记任何 MCP 服务器；没有时 api.mcp 各调用回 ok:false。')}</EmptyHint>}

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
                    // 否则这一条会在下次落盘读取时被当成空壳丢掉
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
