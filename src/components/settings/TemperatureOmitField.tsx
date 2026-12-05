/**
 * 「不发送 temperature」开关。
 *
 * 独立成小组件是体积纪律：提供商配置页已经接近 1000 行硬上限，
 * 这类单字段控件不再继续往 ConfigBody 里堆。
 */
import { t } from '../../i18n'
import type { ProviderPreset } from '../../ai/providers'
import type { ProviderConfig } from '../../ai/settings'

export function TemperatureOmitField({
  cfg,
  preset,
  patchProvider,
}: {
  cfg: ProviderConfig
  preset?: ProviderPreset
  patchProvider: (id: string, patch: Partial<ProviderConfig>) => void
}) {
  return (
    <label className="flex items-start gap-2.5 cursor-pointer">
      <input
        type="checkbox"
        checked={cfg.quirks?.omitTemperature ?? preset?.quirks?.omitTemperature ?? false}
        onChange={(e) =>
          patchProvider(cfg.id, {
            quirks: {
              ...preset?.quirks,
              ...cfg.quirks,
              omitTemperature: e.target.checked,
            },
          })
        }
        className="mt-0.5 rounded border-line text-seal focus:ring-seal"
      />
      <div>
        <span className="text-[12px] font-medium text-ink-strong">{t('不发送 temperature 参数')}</span>
        <p className="text-[11px] text-ink-faint">
          {t('部分推理模型只接受默认温度（传 0.5 会 400）。o1/o3、gpt-5/gpt-6 等已按模型名自动省略；这里可对所有模型强制不发送。')}
        </p>
      </div>
    </label>
  )
}
