/**
 * 浏览历史：记「按页签实际看过的顺序」，供 Ctrl+B 连续回退。
 *
 * 它**不是** resident.recent：后者是「哪些页签该常驻 DOM」的最近使用表，去重、
 * 只留最近 8 条，来回切两次就只剩 A/B 两片；拿它当「上一页」会变成两页之间来回跳。
 * 这里保留完整的访问栈与游标，回退一次游标退一格，再回退还能继续往前。
 *
 * 规则与浏览器后退一致：
 * - 当前页重复登记（切回来、宿主重渲染）不产生新记录；
 * - 从历史中间打开了新页签，原来的前进分支被截断；
 * - 回退跨过已关闭的页签，直接落到仍打开的上一个；
 * - 容量有上限，最旧的记录先丢。
 *
 * 纯函数在前（可单测），模块底部那一小份外部状态只给工作区用。
 */

export const NAV_HISTORY_MAX = 50

export interface NavHistoryState {
  entries: readonly string[]
  /** 当前停在 entries 的哪一项；空栈为 -1 */
  cursor: number
}

export function createNavHistory(): NavHistoryState {
  return { entries: [], cursor: -1 }
}

/**
 * 登记一次可见页签。返回新状态；值没变时原样返回，避免无意义的通知。
 */
export function recordNavVisit(
  state: NavHistoryState,
  id: string,
  cap: number = NAV_HISTORY_MAX,
): NavHistoryState {
  if (!id || cap <= 0) return cap <= 0 ? createNavHistory() : state
  if (state.entries[state.cursor] === id) return state
  // 正好是历史里的下一项：这是「前进」，不截断后面的分支。
  if (state.entries[state.cursor + 1] === id) {
    return { ...state, cursor: state.cursor + 1 }
  }
  const entries = state.entries.slice(0, state.cursor + 1)
  entries.push(id)
  if (entries.length > cap) entries.splice(0, entries.length - cap)
  return { entries, cursor: entries.length - 1 }
}

/**
 * 找当前页之前最近、且仍打开的页签；找不到返回 null（调用方什么都不做）。
 * 找到时一并返回游标已经退到目标的新状态，紧接的下一次回退才能继续往前。
 */
export function navBackTarget(
  state: NavHistoryState,
  currentId: string | null,
  isOpen: (id: string) => boolean,
): { id: string; state: NavHistoryState } | null {
  if (!currentId || !state.entries.length) return null
  const found = state.entries.lastIndexOf(currentId)
  // 当前页可能还没登记（effect 慢一拍）：从栈顶往前找，而不是从游标前一项开始漏掉它。
  const cursor = found >= 0 ? found : state.entries.length
  for (let i = cursor - 1; i >= 0; i--) {
    const id = state.entries[i]
    if (id !== currentId && isOpen(id)) {
      return { id, state: { ...state, cursor: i } }
    }
  }
  return null
}

/* ---------- 工作区里的那一份 ---------- */

let current: NavHistoryState = createNavHistory()

export function recordTabVisit(id: string): void {
  current = recordNavVisit(current, id)
}

/** 回退并返回目标页签 id；没有可回退的页签时返回 null。 */
export function previousTabVisit(
  activeId: string | null,
  isOpen: (id: string) => boolean,
): string | null {
  const target = navBackTarget(current, activeId, isOpen)
  if (!target) return null
  current = target.state
  return target.id
}

export function readNavHistory(): NavHistoryState {
  return current
}

/** 测试用：清空浏览历史。 */
export function __resetNavHistory(): void {
  current = createNavHistory()
}
