/**
 * Per-agent settings · Skills tab: lists every skill available to this agent.
 *
 * Two sources, one list:
 * - External skills scanned from `agents/{id}/skills/`;
 * - Built-in skills packaged read-only under the `@unyra/skills/` virtual directory.
 *
 * **Read-only** for built-ins; external skills are user-placed directories with a SKILL.md
 * (YAML frontmatter). The page shows what exists, the frontmatter, and where the directory lives.
 *
 * Injection: the role only gets a lightweight index (id/name/alias/short description); the full
 * frontmatter is composed into the system prompt when the work starts, and the model reads the
 * body itself via `files.read`.
 */
import { useState, useSyncExternalStore } from 'react'
import { FolderOpen, RefreshCw } from 'lucide-react'
import type { AgentProfileId } from '../../../../agent/agentProfile'
import { agentSkillsDirOf } from '../../../../agent/agentPaths'
import { refreshAgentSkills, skillsOfAgent, subscribeAgentSkills } from '../../../../agent/skillStore'
import { userAbsPath } from '../../../../lib/storage'
import { t } from '../../../../i18n'
import { EmptyHint, SectionHead } from './shared'

export function SkillTab({ agentId }: { agentId: AgentProfileId }) {
  const mine = useSyncExternalStore(subscribeAgentSkills, () => skillsOfAgent(agentId))
  const [busy, setBusy] = useState(false)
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
        <SectionHead title={t('Skills')} />
        <p className="mb-2 text-[11.5px] leading-relaxed text-ink-faint">
          {t(
            'The role layer injects only a lightweight skill index (id, name, aliases, short description) to decide whether to dispatch to work. Starting work also injects each skill\'s YAML frontmatter (name, description, directory) without the body. When work needs it, it reads SKILL.md from the injected directory, then reads references and runs scripts as instructed.',
          )}
        </p>
        <p className="mb-3 text-[11.5px] leading-relaxed text-ink-faint">
          {t(
            'Every skill available to this agent is listed here: skills in the external skills directory plus the read-only built-in skills packaged with the app (@unyra/skills).',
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
            <span>{t('Rescan')}</span>
          </button>
        </div>

        {mine.length === 0 ? (
          <EmptyHint>
            {t('This agent has no skills yet. Add skill directories (each with a SKILL.md starting with YAML frontmatter), then click Rescan.')}
          </EmptyHint>
        ) : (
          <div className="flex flex-col gap-2">
            {mine.map((skill) => (
              <div
                key={(skill.builtin ? 'builtin:' : 'external:') + skill.dirName}
                className="rounded-xl border border-line bg-card/60 px-3 py-2.5"
              >
                <div className="flex items-baseline gap-2">
                  <span className="text-[12.5px] font-medium text-ink-strong">{skill.name}</span>
                  <span className="font-mono text-[11px] text-ink-faint">{skill.dirName}</span>
                  <span
                    className={
                      'ml-auto shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ' +
                      (skill.builtin
                        ? 'bg-seal/10 text-seal-deep'
                        : 'bg-line/60 text-ink-faint')
                    }
                  >
                    {skill.builtin ? t('Built-in · read-only') : t('External')}
                  </span>
                </div>
                <div className="mt-1 truncate font-mono text-[10.5px] text-ink-faint">
                  {skill.absDir ?? skill.relDir}
                </div>
                {skill.description && (
                  <p className="mt-1 text-[11.5px] leading-relaxed text-ink-soft">{skill.description}</p>
                )}
                <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-paper-deep/50 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-ink-faint">
                  {skill.frontmatter || t('(No YAML frontmatter: not injected, listed by directory name only)')}
                </pre>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}