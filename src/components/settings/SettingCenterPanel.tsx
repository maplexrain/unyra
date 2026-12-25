/**
 * Settings → Setting center: every setting module registered in src/settings (the same
 * registry the agent calls through api.setting.*) is listed here with its stable id, the
 * callable interface signature, current values, and its own form component.
 *
 * Currently **hidden**: it is not listed in tabs.ts, and SettingsPanel has no branch for it.
 * Each module keeps its own named page (provider / appearance / reminder / notify / …), so the
 * center was a duplicate index; the registry itself stays live because api.setting.* reads it.
 * To bring the page back, add the tab to ALL_TABS and a `<SettingCenterPanel />` branch.
 */
import { SlidersHorizontal } from 'lucide-react'
import { listSettingModules, settingModuleSignature } from '../../settings'
import { t } from '../../i18n'
import { pane } from '../Pane'

export function SettingCenterPanel() {
  const modules = listSettingModules()
  return (
    <div className={pane(4, true)}>
      <div className="flex flex-col gap-2 border-b border-line pb-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal size={16} className="text-seal" />
          <h2 className="text-[14px] font-semibold text-ink-strong">{t('Setting center')}</h2>
        </div>
        <p className="text-[11.5px] leading-relaxed text-ink-soft">
          {t('Every registered setting module is listed here: each has a stable id, a callable interface signature for agents, and one shared settings form. Agents find modules with api.setting.list / search and change them with api.setting.set — a setting bubble with the form pops up in the current chat, where you can also adjust it directly.')}
        </p>
      </div>

      {modules.length === 0 ? (
        <p className="text-[12px] text-ink-faint">{t('No setting modules are registered yet.')}</p>
      ) : (
        modules.map((module) => {
          const Form = module.form
          return (
            <section key={module.id} className="rounded-xl border border-line/70 bg-card/50 p-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-ink-strong">{t(module.title)}</h3>
                <code className="rounded bg-line/30 px-1.5 py-0.5 text-[10.5px] text-ink-soft">{module.id}</code>
              </div>
              <p className="mt-1 text-[11.5px] leading-relaxed text-ink-soft">{t(module.description)}</p>
              <div className="mt-2.5 max-h-[560px] overflow-x-hidden overflow-y-auto rounded-lg border border-line/60 bg-paper/55">
                <Form />
              </div>
              <div className="mt-2.5">
                <div className="text-[10.5px] font-medium text-ink-faint">{t('Callable interface')}</div>
                <code className="mt-1 block break-all rounded-md bg-line/25 px-2 py-1.5 text-[10.5px] leading-relaxed text-ink-soft">
                  {settingModuleSignature(module)}
                </code>
              </div>
            </section>
          )
        })
      )}
    </div>
  )
}