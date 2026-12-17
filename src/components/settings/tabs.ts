/**
 * This file owns the settings window's tab list and the local memory of 'which page was left
 * on' (TABS / DEV_TAB / get-set tab).
 */

import {
  Activity,
  AppWindow,
  Bell,
  BellRing,
  Bot,
  Database,
  HardDrive,
  Info,
  Keyboard,
  Layers,
  Palette,
  PlugZap,
  Terminal,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react'
import { isDevUnlocked } from '../../lib/devMode'
import { isWeb } from '../../lib/native'

export type TabKey = 'ai' | 'appearance' | 'center' | 'doc-design' | 'input' | 'reminder' | 'notify' | 'performance' | 'window' | 'storage' | 'migration' | 'plugins' | 'update' | 'about' | 'dev'

export interface SubTab {
  key: string
  label: string
}

export interface SettingsTabItem {
  key: TabKey
  label: string
  icon: typeof Bot
  badge?: string
  subTabs?: SubTab[]
}

/**
 * Last page left on: stored in localStorage. The developer tab may return as 'last choice'
 * only if unlocked — without credentials (machine swap, storage cleared) a persisted key must
 * not bypass the password.
 */
const TAB_STORAGE_KEY = 'moji:settings:tab'

export const loadSavedTab = (): TabKey => {
  try {
    const v = localStorage.getItem(TAB_STORAGE_KEY)
    if (v === 'dev') return isDevUnlocked() ? 'dev' : 'ai'
    if (isWeb() && (v === 'window' || v === 'update')) return 'ai'
    const keys: TabKey[] = isWeb()
      ? ['ai', 'appearance', 'center', 'doc-design', 'input', 'reminder', 'notify', 'performance', 'storage', 'migration', 'plugins', 'about']
      : ['ai', 'appearance', 'center', 'doc-design', 'input', 'reminder', 'notify', 'performance', 'window', 'storage', 'migration', 'plugins', 'update', 'about']
    return keys.includes(v as TabKey) ? (v as TabKey) : 'ai'
  } catch {
    return 'ai'
  }
}

export const saveTab = (key: TabKey): void => {
  try {
    localStorage.setItem(TAB_STORAGE_KEY, key)
  } catch {
    // If it cannot be stored, let it go: the tab choice is a 'nice to remember' thing anyway
  }
}

const ALL_TABS: SettingsTabItem[] = [
  {
    key: 'ai',
    label: '模型',
    icon: Bot,
    subTabs: [
      { key: 'providers', label: '提供商与模型' },
      { key: 'search', label: '网络搜索' },
      { key: 'caps', label: '能力接入' },
    ],
  },
  {
    key: 'appearance',
    label: '外观',
    icon: Palette,
    subTabs: [
      { key: 'theme', label: '主题配色' },
      { key: 'background', label: '全局壁纸' },
      { key: 'cards', label: '消息卡牌' },
      { key: 'typography', label: '字体与描边' },
      { key: 'locale', label: '界面语言' },
    ],
  },
  {
    key: 'doc-design',
    label: '设计',
    icon: Layers,
  },
  // Setting module center: unified view of every registered setting module (same registry the agent edits via api.setting.*)
  { key: 'center', label: '设置中心', icon: SlidersHorizontal },
  // 'Input' = keyboard and microphone: rebinding, speech-to-text. Both are 'how words are fed into this app',
  // and grouping them together makes them findable (the tutoring-mode toggle lives in Appearance; it governs display)
  { key: 'input', label: '输入', icon: Keyboard },
  // 'Reminders' = how to call the person when a schedule time arrives. It is neither appearance nor input: sound is the proof that an agreement was kept,
  // unrelated to how the interface looks, so it is its own page (a compact entry at the bottom of the schedule page edits the same data)
  { key: 'reminder', label: '提醒', icon: Bell },
  // 'Notifications' = how to call the person when an agent messages in the background: alert-sound toggle / tone / custom audio.
  // Separate from schedule reminders: one is 'the agreed time arrived', the other is 'someone is looking for you'.
  { key: 'notify', label: '通知', icon: BellRing },
  // 'Performance' = real-time monitoring of frame rate, JS heap memory, active DOM count and jank-cause diagnosis
  { key: 'performance', label: '性能', icon: Activity },
  // 'Window' and 'Storage' are both **global** settings: follow the machine, belong to no user,
  // unlike the previous two (which follow the user, stored in the user directory), so they are listed separately afterward
  { key: 'window', label: '窗口', icon: AppWindow },
  { key: 'storage', label: '存储', icon: HardDrive },
  { key: 'migration', label: '数据迁移', icon: Database },
  // Plugins are their own category: user plugins follow the data directory ({root}/plugins/{uuid}/).
  // This page is the plugin management list; a plugin's own config page is registered by the plugin, opened from the top-bar 'Plugins'.
  { key: 'plugins', label: '插件', icon: PlugZap },
  // Update: toggle, manual check, installer and download progress all live here.
  // The top-bar entry appears **only after the download finishes**; ordinarily, to ask 'is there a newer version' you must come here
  { key: 'update', label: '更新', icon: RefreshCw },
  // Version number and 'whose copy this is' both live here: when reporting a problem the user can state the exact version
  { key: 'about', label: '关于', icon: Info },
]

export const TABS: SettingsTabItem[] = isWeb()
  ? ALL_TABS.filter((t) => t.key !== 'window' && t.key !== 'update')
  : ALL_TABS


/**
 * The 'Developer' tab is not resident: it appears in the left tab list only if unlocked
 * (credentials in localStorage) or the title was triple-clicked this session. See lib/devMode.
 */
export const DEV_TAB: SettingsTabItem = {
  key: 'dev',
  label: '开发者',
  icon: Terminal,
}
