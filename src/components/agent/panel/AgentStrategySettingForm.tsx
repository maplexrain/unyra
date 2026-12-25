/**
 * In-bubble form for `agent.strategy`: an agent changes its own role/work strategy, then the
 * channel gets the same editable setting bubble as ordinary app settings. The selectors write
 * straight to the agent profile, so the user can adjust the agent's choice without leaving chat.
 */
import { useSyncExternalStore } from 'react'
import { profileOf, updateAgentProfile } from '../../../agent/agentProfile'
import { loadAgentSettings, subscribeAgentSettings } from '../../../agent/settings'
import {
  applyAgentStrategySelection,
  strategyClassesOf,
  type AgentStrategyLayer,
} from '../../../agent/strategy'
import { t, useLocale } from '../../../i18n'

export function AgentStrategySettingForm({ agentId }: { agentId: string }) {
  useLocale()
  const settings = useSyncExternalStore(subscribeAgentSettings, loadAgentSettings, loadAgentSettings)
  const profile = profileOf(settings, agentId)
  const role = strategyClassesOf(profile, 'role')
  const work = strategyClassesOf(profile, 'work')

  const pick = (layer: AgentStrategyLayer, classId: string, optionId: string) => {
    const applied = applyAgentStrategySelection(profile, { [layer]: { [classId]: optionId } })
    if (applied.ok) updateAgentProfile(agentId, { strategies: applied.strategies })
  }

  if (!role.length && !work.length) {
    return <p className="text-[11.5px] leading-relaxed text-ink-faint">{t('No strategies to switch yet.')}</p>
  }

  return (
    <div data-agent-strategy-form className="space-y-2.5">
      {([
        ['role', role],
        ['work', work],
      ] as const).map(([layer, classes]) =>
        classes.length ? (
          <section key={layer} className="space-y-1.5">
            <div className="text-[10px] font-medium uppercase tracking-wide text-ink-faint">
              {t(layer === 'role' ? 'Role layer' : 'Work layer')}
            </div>
            {classes.map((cls) => {
              const selected = cls.options.find((option) => option.id === cls.selected) ?? cls.options[0]
              return (
                <label key={`${layer}:${cls.id}`} className="block">
                  <span className="block text-[11.5px] font-medium text-ink-strong">{t(cls.label)}</span>
                  {cls.description ? (
                    <span className="block text-[10.5px] leading-4 text-ink-faint">{t(cls.description)}</span>
                  ) : null}
                  <select
                    data-agent-strategy-class={`${layer}:${cls.id}`}
                    value={selected?.id ?? ''}
                    onChange={(e) => pick(layer, cls.id, e.target.value)}
                    className="mt-1 w-full rounded-md border border-line bg-card px-2 py-1 text-[12px] text-ink outline-none focus:border-seal"
                  >
                    {cls.options.map((option) => (
                      <option key={option.id} value={option.id}>
                        {t(option.label)}
                      </option>
                    ))}
                  </select>
                  {selected?.description ? (
                    <span className="mt-0.5 block text-[10.5px] leading-4 text-ink-faint">
                      {t(selected.description)}
                    </span>
                  ) : null}
                </label>
              )
            })}
          </section>
        ) : null,
      )}
      <p className="text-[10.5px] leading-4 text-ink-faint">{t('Changes apply immediately.')}</p>
    </div>
  )
}