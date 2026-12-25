import type { DocView, LearnStore, TabRef, VideoRecap, VideoResource } from '../../../learn/types'
import { getNodeOfKind } from '../../../learn/v4/selectors'
import { confirmVideoNodeInStore, updateNodeInStore } from '../../../learn/v4/storeOps'
import type { TabCloseMode } from '../../../learn/tabs'
import type { VideoCreateDraft } from '../../video/VideoStudyTab'
import { t } from '../../../i18n'

/** Host capabilities needed by the video tab bridge (renderGroup is a plain function; a factory is used here instead of a hook). */
export interface VideoTabBridgeDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  openTab: (ref: TabRef, preferredView?: DocView) => void
  activeGoalId: string | null
  onToast: (msg: string) => void
  /** Close the draft tab created in place (the slot holding renderGroup). */
  closeTab: (groupId: string, tabId: string, mode: TabCloseMode) => void
  groupId: string
}

/**
 * The five write-store callbacks of VideoTabLayer (create / title settle / progress / episode /
 * summary).
 *
 * renderGroup is a **plain function** (hooks cannot be called inside), and onCreate must also close
 * the current slot's draft tab — it depends on the slot id, so this is a factory built per slot:
 * each render builds one per slot, same identity semantics as the closure originally inlined in JSX.
 */
export function createVideoTabBridge({ getLatest, set, openTab, activeGoalId, onToast, closeTab, groupId }: VideoTabBridgeDeps) {
  return {
    onCreate: (tabId: string, draft: VideoCreateDraft, videoNodeId?: string) => {
      const id = crypto.randomUUID()
      const now = Date.now()
      const record: VideoResource = {
        id,
        pluginId: draft.pluginId,
        pluginName: draft.pluginName,
        input: draft.input,
        ...(Object.keys(draft.fields).length ? { fields: draft.fields } : {}),
        title: draft.input.slice(0, 60),
        createdAt: now,
      }
      const latest = getLatest()
      let nextStore: LearnStore = { ...latest, videos: [...(latest.videos ?? []), record] }
      if (videoNodeId) {
        const r = confirmVideoNodeInStore(nextStore, videoNodeId, {
          videoId: id,
          input: draft.input,
          title: draft.input.slice(0, 60),
        })
        if (r.ok) nextStore = r.store
      }
      set(nextStore)
      if (videoNodeId) {
        openTab({ kind: 'video', nodeId: videoNodeId, videoId: id, goalId: activeGoalId ?? undefined })
      } else {
        openTab({ kind: 'video', videoId: id })
        closeTab(groupId, tabId, 'self')
      }
    },
    onResolved: (videoId: string, title: string, videoNodeId?: string) => {
      const latest = getLatest()
      const list = latest.videos ?? []
      const cur = list.find((v) => v.id === videoId)
      const vNode = videoNodeId ? getNodeOfKind(latest, videoNodeId, 'video') : undefined
      let touched = false
      let nextVideos = list
      if (cur && cur.title !== title) {
        nextVideos = list.map((v) => (v.id === videoId ? { ...v, title, updatedAt: Date.now() } : v))
        touched = true
      }
      const canRename = vNode && !vNode.data.titleCustomized && vNode.title !== title
      const renamed = canRename ? updateNodeInStore(latest, videoNodeId as string, { title }) : null
      const nextStore = renamed?.ok ? renamed.store : latest
      if (touched || renamed?.ok) set(touched ? { ...nextStore, videos: nextVideos } : nextStore)
    },
    onProgress: (videoId: string, positionMs: number, source?: string) => {
      const latest = getLatest()
      const list = latest.videos ?? []
      const cur = list.find((v) => v.id === videoId)
      if (!cur) return
      set({
        ...latest,
        videos: list.map((v) =>
          v.id === videoId
            ? {
                ...v,
                progress: { ...(source ? { source } : {}), positionMs: Math.round(positionMs), updatedAt: Date.now() },
              }
            : v,
        ),
      })
    },
    onSelection: (videoId: string, source: string, title?: string) => {
      const latest = getLatest()
      const list = latest.videos ?? []
      const cur = list.find((v) => v.id === videoId)
      if (!cur) return
      set({
        ...latest,
        videos: list.map((v) =>
          v.id === videoId
            ? {
                ...v,
                selection: { source, ...(title ? { title } : {}) },
                // Switching episodes resets progress to the new item: old progress must not carry over to another episode.
                progress: { source, positionMs: 0, updatedAt: Date.now() },
              }
            : v,
        ),
      })
    },
    onSaveRecap: (videoId: string, source: string, recap: VideoRecap) => {
      // Video summary (summary + sections **generated in one pass**) is persisted by source; once generated it is not regenerated (entry shows only in empty state).
      if (!recap.summary && !recap.chapters?.length) return
      const latest = getLatest()
      const list = latest.videos ?? []
      const cur = list.find((v) => v.id === videoId)
      if (!cur) return
      set({
        ...latest,
        videos: list.map((v) =>
          v.id === videoId
            ? { ...v, recaps: { ...(v.recaps ?? {}), [source]: recap }, updatedAt: Date.now() }
            : v,
        ),
      })
      if (recap.chapters?.length) {
        onToast(t('Recap and chapters generated: {0} parts, shown as dots on the progress bar', String(recap.chapters.length)))
      } else {
        onToast(t('Recap generated'))
      }
    },
  }
}
