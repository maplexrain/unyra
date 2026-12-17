/**
 * Setting module center entry: importing this module registers all built-in setting
 * modules as a side effect and re-exports the registry API.
 *
 * Registered modules mirror the regular settings pages (general section):
 * - 模型: default provider/model/effort, web search, capability integration (+ mic noise gate)
 * - 外观: theme / background / cards / typography / locale
 * - 输入: shortcuts
 * - 提醒: schedule reminder sound
 * - 通知: agent message sound
 * - 窗口: close behavior
 * - 存储: data storage root
 * - 更新: auto update & update channel
 * Non-setting pages (design assets, performance diagnostics, migration, plugins, about, dev) have no modules.
 */
import './modules/aiDefault'
import './modules/aiSearch'
import './modules/aiCapabilities'
import './modules/appearanceTheme'
import './modules/appearanceBackground'
import './modules/appearanceCards'
import './modules/appearanceTypography'
import './modules/appearanceLocale'
import './modules/inputShortcuts'
import './modules/reminderSound'
import './modules/notify'
import './modules/windowClose'
import './modules/storageRoot'
import './modules/updateSettings'

export * from './types'
export {
  SETTING_APPLY_DELAY_MS,
  registerSettingModule,
  getSettingModule,
  listSettingModules,
  searchSettingModules,
  settingModuleSignature,
  settingModuleInfo,
  validateSettingPatch,
  applySettingPatch,
} from './registry'