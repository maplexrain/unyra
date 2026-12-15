/** This file owns: the focus pane and 'which document this pane is viewing' — focusedGroup / focusedTab / setFocus, plus reverse lookup of which pane a tab is in */

import type { LearnTab } from '../types'
import { groupOf, settle, withDocs } from './core'
import { FIRST_GROUP } from './layout'
import type { DocGroup, DocWorkspace } from './types'

/* ---------- Read ---------- */

/** Focus group; when the focus points at a group that no longer exists, fall back to the first group (also holds up when state.json was hand-edited) */
export function focusedGroup(docs: DocWorkspace): DocGroup {
  return groupOf(docs, docs.focus) ?? docs.groups[0] ?? { id: FIRST_GROUP, tabs: [], active: null }
}

/** The active tab in the focus group; null when there is none (single source for 'which document is being viewed now') */
export function focusedTab(docs: DocWorkspace): LearnTab | null {
  const g = focusedGroup(docs)
  return g.tabs.find((t) => t.id === g.active) ?? null
}

/** Which group a given tab is in; null when it is in no group (just closed) */
export function groupIdOfTab(docs: DocWorkspace, tabId: string): string | null {
  for (const g of docs.groups) if (g.tabs.some((t) => t.id === tabId)) return g.id
  return null
}

export function findTab(docs: DocWorkspace, tabId: string): LearnTab | undefined {
  for (const g of docs.groups) {
    const t = g.tabs.find((x) => x.id === tabId)
    if (t) return t
  }
  return undefined
}

/** Set focus (clicking a pane or opening a tab into a pane both go through it) */
export function setFocus(docs: DocWorkspace, groupId: string): DocWorkspace {
  return groupOf(docs, groupId) ? settle(withDocs(docs, { focus: groupId })) : docs
}
