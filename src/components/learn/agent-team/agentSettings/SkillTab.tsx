/**
 * Per-agent settings · Skills tab: lists existing skills under `agents/{id}/skills/`.
 *
 * **Read-only**: a skill is external material — a directory plus a SKILL.md (with YAML
 * frontmatter) — placed here by the user (or landed by a download/import flow). There is no
 * editor here, to avoid a half-built write path (the body can be hundreds of lines, plus
 * references/). The page shows three things: what exists, the frontmatter, and where the
 * directory lives.
 *
 * Injection: the role only gets a lightweight index (id/name/alias/short description); the full
 * frontmatter is composed into the system prompt when the work starts, and the model reads the
 * body itself via `files.read`.
 */
import { useState, useSyncExternalStore } from 'react'
import { FolderOpen, RefreshCw } from 'lucide-react'
import type { AgentProfileId } from '../../../../agent/agentProfile'
import { agentSkillsDirOf } from '../../../../agent/agentPaths'
import { allAgentSkills, refreshAgentSkills, subscribeAgentSkills } from '../../../../agent/skillStore'
import { userAbsPath } from '../../../../lib/storage'
import { t } from '../../../../i18n'
import { EmptyHint, SectionHead } from './shared'

export function SkillTab({ agentId }: { agentId: AgentProfileId }) {
  const skills = useSyncExternalStore(subscribeAgentSkills, allAgentSkills)
  const [busy, setBusy] = useState(false)
  const mine = skills.filter((skill) => skill.agentId === agentId)
  const relDir = agentSkillsDirOf(agentId)
  const absDir = userAbsPath(relDir)

  const refresh = async () => {
    setBusy(true)
    try {
      await refreshAgentSkills()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col divide-y divide-line/60">
      <section className="py-4">
        <SectionHead title={t('技能（skills）')} />
        <p className="mb-2 text-[11.5px] leading-relaxed text-ink-faint">
          {t(
            'role 层只注入轻量技能索引（id、名称、别名、短描述），用来判断该不该派给 work；启动 work 时系统再注入每个 skill 的 YAML frontmatter（名字、描述、目录），正文不进上下文。work 判断要用时，先 pathlist 拿 skills 路径、files 读 SKILL.md 正文，再按正文读 references / 跑 scripts。',
          )}
        </p>
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-line/70 bg-paper-deep/40 px-3 py-2">
          <FolderOpen size={12} className="shrink-0 text-ink-faint" />
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-ink-soft">
            {absDir ?? relDir}
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy}
            className="flex shrink-0 items-center gap-1 rounded-lg border border-line bg-card px-2 py-1 text-[11.5px] text-ink-soft transition hover:border-line-strong hover:text-ink disabled:opacity-50"
          >
            <RefreshCw size={11} className={busy ? 'animate-spin' : ''} />
            <span>{t('重新扫描')}</span>
          </button>
        </div>

        {mine.length === 0 ? (
          <EmptyHint>
            {t('这位智能体还没有技能。把 skill 目录放进去（每个目录一份 SKILL.md，开头是 YAML frontmatter），再点「重新扫描」。')}
          </EmptyHint>
        ) : (
          <div className="flex flex-col gap-2">
            {mine.map((skill) => (
              <div key={skill.dirName} className="rounded-xl border border-line bg-card/60 px-3 py-2.5">
                <div className="flex items-baseline gap-2">
                  <span className="text-[12.5px] font-medium text-ink-strong">{skill.name}</span>
                  <span className="font-mono text-[11px] text-ink-faint">{skill.dirName}</span>
                </div>
                {skill.description && (
                  <p className="mt-1 text-[11.5px] leading-relaxed text-ink-soft">{skill.description}</p>
                )}
                <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-paper-deep/50 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-ink-faint">
                  {skill.frontmatter || t('（没有 YAML frontmatter：不会注入，只按目录名列出）')}
                </pre>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
