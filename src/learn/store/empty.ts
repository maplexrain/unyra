/** Shape of an empty store: what a new user (or a cleared store) opens with; see emptyLearnStore. */

import type { LearnStore } from '../types'
import { emptyMemoryStore } from '../memory'
import { emptyDocs, ensureSettingsTab } from '../groups'
import { emptySchedule } from '../schedule'

export function emptyLearnStore(): LearnStore {
  return {
    version: 2,
    nodes: {},
    edges: [],
    goals: [],
    conversations: [],
    questionBank: {},
    relay: {},
    resources: {},
    // Memory store: long-term cross-goal, work per goal (see learn/memory); an empty store means both sides empty
    memory: emptyMemoryStore(),
    activeGoalId: null,
    activeNodeId: null,
    activeConversationId: null,
    // Document area starts with one set; the settings page is a global persistent page, already in the bar at startup (does not steal the blank page's active state)
    docArea: ensureSettingsTab(emptyDocs()),
    drafts: {},
    docScroll: {},
    localFiles: [],
    favorites: [],
    favGroups: [],
    // Schedule: empty list + default ringtone (see learn/schedule)
    schedule: emptySchedule(),
  }
}
