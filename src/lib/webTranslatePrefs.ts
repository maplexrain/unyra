/**
 * 浏览器页签自动整页翻译的开关。
 *
 * 默认开启、默认先走 AI；AI 失败（未配置 Key、网络错误等）时由调用方回落极速翻译。
 * 这只是界面偏好，放 localStorage；手动翻译仍然随时可用。
 */
import { useSyncExternalStore } from 'react'

export interface WebTranslatePrefs {
  auto: boolean
}

const STORAGE_KEY = 'moji.web-translate-auto.v1'
const DEFAULT: WebTranslatePrefs = { auto: true }
let cache: WebTranslatePrefs | null = null
const listeners = new Set<() => void>()

export function loadWebTranslatePrefs(): WebTranslatePrefs {
  if (cache) return cache
  try {
    if (typeof localStorage === 'undefined') return (cache = { ...DEFAULT })
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    cache =
      parsed && typeof parsed === 'object' && typeof (parsed as { auto?: unknown }).auto === 'boolean'
        ? { auto: (parsed as { auto: boolean }).auto }
        : { ...DEFAULT }
  } catch {
    cache = { ...DEFAULT }
  }
  return cache
}

export function setWebTranslatePrefs(patch: Partial<WebTranslatePrefs>): WebTranslatePrefs {
  const next = { ...loadWebTranslatePrefs(), ...patch }
  cache = next
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // 记住偏好不是关键路径
  }
  for (const listener of [...listeners]) listener()
  return next
}

export function subscribeWebTranslatePrefs(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useWebTranslatePrefs(): WebTranslatePrefs {
  return useSyncExternalStore(subscribeWebTranslatePrefs, loadWebTranslatePrefs, loadWebTranslatePrefs)
}
