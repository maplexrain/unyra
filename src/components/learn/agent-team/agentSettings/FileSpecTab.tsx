/**
 * Single-agent settings · file content generation spec library (fileSpec) page.
 *
 * This page is the **registry** behind the topology file node's "content generation" button:
 * only file types registered here get that button on the card, and only here can the agent
 * find "how this kind of file should be written". It must therefore be **browsable** — each
 * entry lays out verbatim what the agent will read: applicable extensions, the owning role,
 * structure skeleton (schema), writing guide (guide), minimal example (example), and validator
 * checks (validator).
 *
 * **Read-only**: the spec library ships with the code (src/learn/fileContent/specs.ts); no
 * editor here — letting rules be edited in the UI would turn "the rules every agent sees" into
 * versionless, unchecked dirty data. The agent side reads the same content through
 * `api.fileSpec.list / get (/ validate)` (see sandbox/api/fileSpec.ts).
 */
import { useMemo, useState } from 'react'
import { ChevronRight, FileCode2, Search, ShieldCheck } from 'lucide-react'
import { t } from '../../../../i18n'
import {
  FILE_CONTENT_SPEC_IDS,
  fileContentAgentOf,
  getFileContentSpec,
  type FileContentSpecId,
} from '../../../../learn/fileContent/specs'
import { agentNameOf, profileOf } from '../../../../agent/agentProfile'
import { loadAgentSettings } from '../../../../agent/settings'
import { EmptyHint, SectionHead } from './shared'

/** A cell in the spec library: title + monospace body. schema / example may run dozens of lines; each scrolls on its own so the whole page is not blown out */
function SpecBlock({ title, body }: { title: string; body: string }) {
  return (
    <div className="mt-3">
      <div className="mb-1 text-[11.5px] font-medium text-ink-soft">{title}</div>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line/60 bg-paper-deep/40 px-3 py-2 font-mono text-[11px] leading-relaxed text-ink-soft">
        {body}
      </pre>
    </div>
  )
}

export function FileSpecTab() {
  const [picked, setPicked] = useState<FileContentSpecId>(FILE_CONTENT_SPEC_IDS[0] ?? 'superdoc')
  const [query, setQuery] = useState('')
  const settings = loadAgentSettings()

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return FILE_CONTENT_SPEC_IDS.map((id) => {
      const spec = getFileContentSpec(id)!
      const role = fileContentAgentOf(id)
      const owner = agentNameOf(profileOf(settings, role), role)
      return { spec, owner }
    }).filter(({ spec, owner }) => {
      if (!q) return true
      return (
        spec.id.includes(q) ||
        spec.label.toLowerCase().includes(q) ||
        spec.extensions.some((ext) => ext.includes(q)) ||
        owner.toLowerCase().includes(q)
      )
    })
  }, [query, settings])

  const current = rows.find((row) => row.spec.id === picked) ?? rows[0] ?? null

  return (
    <div className="flex flex-col py-4">
      <SectionHead title={t('文件内容生成说明库')} />
      <p className="mb-3 text-[11.5px] leading-relaxed text-ink-faint">
        {t(
          '这份说明库就是「内容生成」按钮的注册表：只有登记在这里的文件类型，拓扑卡面上才会出现那颗按钮，agent 才拿得到结构骨架与写法。agent 侧同一份内容走 api.fileSpec.list / get；写完调 api.fileSpec.validate 自检。',
        )}
      </p>

      <div className="mb-3 flex items-center gap-2 rounded-lg border border-line bg-card px-2.5 py-1.5">
        <Search size={12} className="shrink-0 text-ink-faint" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('按类型 / 扩展名 / 承接智能体筛选…')}
          className="min-w-0 flex-1 bg-transparent text-[12px] text-ink-strong outline-none placeholder:text-ink-faint"
        />
        <span className="shrink-0 text-[11px] text-ink-faint">
          {t('已注册 {0} 类', FILE_CONTENT_SPEC_IDS.length)}
        </span>
      </div>

      {rows.length === 0 ? (
        <EmptyHint>{t('没有匹配的文件类型。')}</EmptyHint>
      ) : (
        <div className="grid min-h-0 grid-cols-[minmax(180px,220px)_minmax(0,1fr)] gap-3">
          {/* Left: type list */}
          <div className="flex flex-col gap-1.5">
            {rows.map(({ spec }) => {
              const active = current?.spec.id === spec.id
              return (
                <button
                  key={spec.id}
                  type="button"
                  onClick={() => setPicked(spec.id)}
                  className={`flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left transition ${
                    active
                      ? 'border-seal/45 bg-seal/8 text-ink-strong'
                      : 'border-line bg-card/50 text-ink-soft hover:border-line-strong hover:text-ink'
                  }`}
                >
                  <FileCode2 size={13} className={active ? 'shrink-0 text-seal-deep' : 'shrink-0 text-ink-faint'} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-medium">{t(spec.label)}</span>
                    <span className="block truncate font-mono text-[10.5px] text-ink-faint">
                      {spec.extensions.join(' · ')}
                    </span>
                  </span>
                  <ChevronRight size={12} className={active ? 'shrink-0 text-seal-deep' : 'shrink-0 text-ink-faint/60'} />
                </button>
              )
            })}
          </div>

          {/* Right: full spec for this type */}
          {current && (
            <div className="min-w-0 rounded-2xl border border-line bg-card/60 px-3.5 py-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[13px] font-semibold text-ink-strong">{t(current.spec.label)}</span>
                <span className="rounded-md bg-paper-deep/60 px-1.5 py-0.5 font-mono text-[10.5px] text-ink-faint">
                  {current.spec.id}
                </span>
                <span className="rounded-md bg-seal/10 px-1.5 py-0.5 text-[10.5px] text-seal-deep">
                  {t('承接：{0}', current.owner)}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-ink-faint">
                {current.spec.extensions.map((ext) => (
                  <span key={ext} className="rounded border border-line/70 px-1.5 py-0.5">
                    {ext}
                  </span>
                ))}
              </div>
              <p className="mt-2 text-[11.5px] leading-relaxed text-ink-soft">{t(current.spec.summary)}</p>

              <SpecBlock title={t('结构骨架（schema）')} body={current.spec.schema} />
              <SpecBlock title={t('写法指南（guide）')} body={current.spec.guide} />
              <SpecBlock title={t('最小样例（example）')} body={current.spec.example} />

              <div className="mt-3 flex items-start gap-1.5 rounded-xl border border-line/70 bg-paper-deep/40 px-2.5 py-2">
                <ShieldCheck size={12} className="mt-0.5 shrink-0 text-seal-deep" />
                <span className="text-[11px] leading-relaxed text-ink-soft">
                  <span className="font-medium text-ink-strong">{t('校验器检查项：')}</span>
                  {current.spec.validator}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}