/** 空库的形状：新用户（或清空之后）打开时看到的那一份，见 emptyLearnStore。 */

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
    tmp: {},
    resources: {},
    // 记忆库：长期跨目标、工作按目标（见 learn/memory）；空库就是两边都空
    memory: emptyMemoryStore(),
    activeGoalId: null,
    activeNodeId: null,
    activeConversationId: null,
    // 文档区从一组开始；设置页是全局常驻页，开场就在栏上（不抢空白页的激活）
    docArea: ensureSettingsTab(emptyDocs()),
    drafts: {},
    docScroll: {},
    localFiles: [],
    favorites: [],
    favGroups: [],
    // 日程：空清单 + 默认铃声（见 learn/schedule）
    schedule: emptySchedule(),
  }
}
