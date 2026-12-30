/**
 * "Open in a tab" for a browser page that is currently embedded in a conversation message.
 *
 * The page was already opened as a normal agent web tab (`openAgentWebTab` created a doc-area tab
 * with the agent's persistent partition); the message card merely hosts that tab's guest. Opening
 * it in a tab must therefore **reveal that same tab** — same tab id, same partition, same browser
 * instance — instead of creating a second user tab that happens to load the same URL.
 */
import { activateIn } from '../groups/tabs'
import { setFocus } from '../groups/focus'
import { liveLearnStore, updateLiveLearnStore } from '../store/live'
import { noteAgentWebTab } from './agentWebTabs'
import { dismissEmbeddedWebPage, livePageByTab } from './embeddedWebPages'
import { patchWebPageMessage } from './webPageMessages'
import { webviewOf } from './webviewRegistry'

function liveUrlOf(tabId: string): string | null {
  try {
    const url = webviewOf(tabId)?.getURL?.()
    return typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null
  } catch {
    return null
  }
}

/**
 * Reveal the agent tab behind an embedded page in the document area.
 *
 * Returns false when the tab no longer exists (closed meanwhile), so the caller can fall back to
 * opening the URL as a fresh user tab for a dead history card.
 */
export function openWebPageInTab(tabId: string, fallbackUrl?: string): boolean {
  const store = liveLearnStore()
  if (!store || !tabId) return false
  let located: { groupId: string; agentId?: string } | null = null
  for (const group of store.docArea.groups) {
    const tab = group.tabs.find((t) => t.id === tabId)
    if (tab) {
      located = {
        groupId: group.id,
        ...(tab.ref.kind === 'web' && tab.ref.owner === 'agent' && tab.ref.agentId ? { agentId: tab.ref.agentId } : {}),
      }
      break
    }
  }
  if (!located) return false

  const url = liveUrlOf(tabId) || fallbackUrl?.trim() || null
  updateLiveLearnStore((s) => {
    let groupId: string | null = null
    for (const group of s.docArea.groups) {
      if (group.tabs.some((t) => t.id === tabId)) {
        groupId = group.id
        break
      }
    }
    if (!groupId) return s
    let docArea = s.docArea
    if (url) {
      docArea = {
        ...docArea,
        groups: docArea.groups.map((group) =>
          group.id !== groupId
            ? group
            : {
                ...group,
                tabs: group.tabs.map((tab) =>
                  tab.id === tabId && tab.ref.kind === 'web' && tab.ref.url !== url
                    ? { ...tab, ref: { ...tab.ref, url } }
                    : tab,
                ),
              },
        ),
      }
    }
    return { ...s, docArea: activateIn(setFocus(docArea, groupId), groupId, tabId) }
  })
  if (located.agentId) noteAgentWebTab(located.agentId, tabId)

  const live = livePageByTab(tabId)
  if (live) {
    // The card stops hosting the guest; the tab layer now mounts the same tab id in the document area.
    dismissEmbeddedWebPage(live.id)
    patchWebPageMessage(live.id, {
      alive: false,
      inTab: true,
      ...(url ? { url } : {}),
    })
  }
  return true
}