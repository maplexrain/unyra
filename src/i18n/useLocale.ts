/**
 * Read the UI language in components: the component re-renders when the language changes.
 *
 * Only the App root and two memoized components (MessageRow / DocPane) need to subscribe
 * explicitly — everything else follows the parent's re-render on language switch. memo blocks
 * the props shallow-equal branch, so memoized components must subscribe on their own.
 */
import { useSyncExternalStore } from 'react'
import { getLocale, subscribeLocale, type Locale } from './index'

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocale)
}
