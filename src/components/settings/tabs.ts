/**
 * This file owns the settings window's tab list and the local memory of 'which page was left
 * on' (TABS / DEV_TAB / get-set tab).
 */

import {
  Activity,
  AppWindow,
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
} from 'lucide-react'
import { isDevUnlocked } from '../../lib/devMode'
import { isWeb } from '../../lib/native'

export type TabKey = 'ai' | 'appearance' | 'doc-design' | 'input' | 'notify' | 'performance' | 'window' | 'storage' | 'migration' | 'plugins' | 'update' | 'about' | 'dev'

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
    // Retired tabs: the reminder and notification pages were merged, so an old 'reminder' lands on
    // the merged page instead of being thrown back to the first tab.
    if (v === 'reminder') return 'notify'
    const keys: TabKey[] = isWeb()
      ? ['ai', 'appearance', 'doc-design', 'input', 'notify', 'performance', 'storage', 'migration', 'plugins', 'about']
      : ['ai', 'appearance', 'doc-design', 'input', 'notify', 'performance', 'window', 'storage', 'migration', 'plugins', 'update', 'about']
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
    label: 'Model',
    icon: Bot,
    subTabs: [
      { key: 'providers', label: 'Providers & models' },
      { key: 'search', label: 'Web search' },
      { key: 'caps', label: 'Capabilities' },
    ],
  },
  {
    key: 'appearance',
    label: 'Appearance',
    icon: Palette,
    subTabs: [
      { key: 'theme', label: 'Theme colors' },
      { key: 'background', label: 'Wallpaper' },
      { key: 'cards', label: 'Message cards' },
      { key: 'typography', label: 'Font & stroke' },
      { key: 'locale', label: 'Language' },
    ],
  },
  {
    key: 'doc-design',
    label: 'Design',
    icon: Layers,
  },
  // 'Input' = keyboard and microphone: rebinding, speech-to-text. Both are 'how words are fed into this app',
  // and grouping them together makes them findable (the tutoring-mode toggle lives in Appearance; it governs display)
  { key: 'input', label: 'Input', icon: Keyboard },
  /**
   * 'Reminders & notifications' = how the app calls for the person, once for both triggers: the
   * agreed schedule time arrived (user-level ringtone, also editable from the schedule page) and an
   * agent messaged in the background (this-device tone). Two tabs asked the same question twice and
   * each held a single row of options, so they were merged into one page.
   */
  { key: 'notify', label: 'Reminders & notifications', icon: BellRing },
  // 'Performance' = real-time monitoring of frame rate, JS heap memory, active DOM count and jank-cause diagnosis
  { key: 'performance', label: 'Performance', icon: Activity },
  // 'Window' and 'Storage' are both **global** settings: follow the machine, belong to no user,
  // unlike the previous two (which follow the user, stored in the user directory), so they are listed separately afterward
  { key: 'window', label: 'Window', icon: AppWindow },
  { key: 'storage', label: 'Storage', icon: HardDrive },
  { key: 'migration', label: 'Data migration', icon: Database },
  // Plugins are their own category: user plugins follow the data directory ({root}/plugins/{uuid}/).
  // This page is the plugin management list; a plugin's own config page is registered by the plugin, opened from the top-bar 'Plugins'.
  { key: 'plugins', label: 'Plugins', icon: PlugZap },
  // Update: toggle, manual check, installer and download progress all live here.
  // The top-bar entry appears **only after the download finishes**; ordinarily, to ask 'is there a newer version' you must come here
  { key: 'update', label: 'Updates', icon: RefreshCw },
  // Version number and 'whose copy this is' both live here: when reporting a problem the user can state the exact version
  { key: 'about', label: 'About', icon: Info },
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
  label: 'Developer',
  icon: Terminal,
}
