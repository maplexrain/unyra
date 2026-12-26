import { useEffect } from 'react'
import type { DocSource } from '../NodeNote'
import type { KnowledgeNode, LearnStore, TabRef, DocView } from '../../../learn/types'
import type { ChipPayload } from '../../../lib/docChip'
import { setChipOpener } from '../../../lib/docChip'
import { setWebLinkHandler } from '../../../lib/externalLink'
import { setSponsorsOpener } from '../../../lib/sponsorDoc'
import { setVideoBlockHost, cleanVideoNodeUuid, type VideoBlockData, type VideoEpisodeItem } from '../../../lib/videosBlock'
import { setQuoteBlockHost } from '../../../lib/quoteBlock'
import { setAiqaBlockHost } from '../../../lib/aiqaBlock'
import { setPlotFixHandler } from '../../../lib/plot'
import { setStaticView } from '../../../lib/staticView'
import { setAliasImageView } from '../../../lib/aliasImages'
import { readUserBinary } from '../../../lib/storage'
import { parseAlias, resolveAliasUserRel } from '../../../learn/pathAliases'
import {
  cachedResourceUrl,
  findResource,
  loadResourceImage,
  revealResource,
  subscribeResources,
} from '../../../learn/static'
import { resolveVideoSource } from '../../../lib/videoPlugins'
import { lineRangeToOffsets, localRevealKey, nodeRevealKey, requestSourceReveal } from '../../../lib/docReveal'
import { getNode, getNodesByKind, getParents } from '../../../learn/v4/selectors'
import { updateNodeInStore } from '../../../learn/v4/storeOps'
import type { NodeRecord } from '../../../learn/v4/types'
import { nodePathOf } from '../../../learn/paths'
import { resolveDisplayedConversation } from '../../../learn/v4/view'
import { setEffortNotice } from '../../../learn/effortGuard'
import type { useAgent } from '../../../learn/useAgent'
import { resolveQuoteTarget, findPlotFenceRange } from './quoteTarget'
import { t } from '../../../i18n'

type AgentApi = ReturnType<typeof useAgent>

/** Host capabilities and derived values needed for host wiring */
export interface HostWiringDeps {
  onToast: (msg: string) => void
  activeGoalId: string | null
  store: LearnStore
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  openWebTab: (url: string) => void
  openChip: (p: ChipPayload) => string | null
  openTab: (ref: TabRef, preferredView?: DocView) => void
  docNode: KnowledgeNode | null
  docSource: DocSource | null
  agent: AgentApi
}

/**
 * A video code block receives only a uuid: look up by node id first, then videoId, then fall
 * back to the current node's upstream video edge.
 */
function findVideoNode(s: LearnStore, raw: string): NodeRecord<'video'> | undefined {
  const list = getNodesByKind(s, 'video')
  const byId = list.find((vn) => vn.id === raw)
  if (byId) return byId
  const byVideo = list.find((vn) => vn.data.videoId === raw)
  if (byVideo) return byVideo
  if (s.activeNodeId) {
    const up = getParents(s, s.activeNodeId).find((n) => n.kind === 'video')
    if (up) return up as NodeRecord<'video'>
  }
  if (s.activeGoalId) {
    const inGoal = list.filter((vn) => vn.goalId === s.activeGoalId)
    if (inGoal.length === 1) return inGoal[0]
  }
  return list.length === 1 ? list[0] : undefined
}

/**
 * Host wiring: register the 'opener / data reader' callbacks into their respective
 * module-level singletons (chip, plugin doc, sponsorship, video code block, quote code
 * block, plot fix, static resource view, web link, effort reminder). These modules do not
 * know the React tree; the host is the sole data owner.
 */
export function useHostWiring({
  onToast,
  activeGoalId,
  store,
  getLatest,
  set,
  openWebTab,
  openChip,
  openTab,
  docNode,
  docSource,
  agent,
}: HostWiringDeps) {
  // Reminder outlet for the thinking-tier uniqueness guard (probe registered in useAgent, see learn/effortGuard):
  // When the user switches tiers manually and a contextual conversation exists, remind that 'the next round recomputes at full price'
  useEffect(() => {
    setEffortNotice(() => {
      onToast(t('Reasoning effort changed: conversations with context will miss provider cache next round and recompute'))
    })
    return () => setEffortNotice(null)
  }, [onToast])

  /**
   * Hand the legacy goal-level resource library's query ability to the document render layer
   * (see lib/staticView). New images use `@files/…` (see lib/aliasImages); this stays only so
   * documents written with `moji:static/<uuid>` before the migration still render.
   *
   * After DOM commit, `![caption](moji:static/<uuid>)` and `[text](moji:static/<uuid>)` in
   * the document need three things: what this resource is in the manifest, the image bytes,
   * and its location in the file manager. These are store and disk matters the render layer
   * does not know, so they are injected here.
   *
   * Depends on the whole store snapshot (not just store.resources): the goal directory is
   * derived from the root node title (see nodeLayout in files.ts); **changing a title swaps
   * the resource's relative path**, and watching only the manifest misses this step. When
   * the registry changes, all rendered documents repaint; the cost is just one signature
   * comparison (see repaint in staticView).
   */
  useEffect(() => {
    if (!activeGoalId) {
      setStaticView(null)
      return
    }
    const goalId = activeGoalId
    setStaticView({
      resource: (uuid) => findResource(getLatest(), goalId, uuid),
      // The synchronous path uses only the in-memory cache: if the image exists, attach it directly so the document does not flash a placeholder first
      cachedUrl: (uuid) => {
        const s = getLatest()
        const res = findResource(s, goalId, uuid)
        return res ? cachedResourceUrl(s, goalId, res) : null
      },
      loadUrl: async (uuid) => {
        const s = getLatest()
        const res = findResource(s, goalId, uuid)
        if (!res) return null
        const loaded = await loadResourceImage(s, goalId, res)
        return loaded?.url ?? null
      },
      reveal: (uuid) => {
        const s = getLatest()
        const res = findResource(s, goalId, uuid)
        if (!res) {
          onToast(t('This resource is no longer in the manifest; it may have been deleted'))
          return
        }
        // revealResource completes a 'relative to current user' path into a full path under the data root
        // (missing this step would look under {root}/docs, where there is no user directory).
        // Location is async, but the file was persisted before registration; no need to wait for the debounced save.
        // Failures only notify, do not throw: disk matters should not interrupt the UI (consistent with node-document location)
        void revealResource(s, goalId, res).then((ok) => {
          if (!ok) onToast(t('Couldn\'t locate the file in the file manager'))
        })
      },
      subscribe: subscribeResources,
    })
    return () => setStaticView(null)
  }, [activeGoalId, store, getLatest, onToast])

  /**
   * `@files/<name>` images: the pure Markdown renderer leaves them as `data-moji-alias-src`, and
   * this reader turns the alias into bytes. The goal files area is the only root; the old static
   * library keeps its own reader above for documents written before this change.
   */
  useEffect(() => {
    if (!activeGoalId) {
      setAliasImageView(null)
      return
    }
    const goalId = activeGoalId
    setAliasImageView({
      load: async (alias) => {
        const parsed = parseAlias(alias)
        if (!parsed || parsed.alias !== 'files' || !parsed.rest) return null
        const rel = resolveAliasUserRel(alias, { goalId })
        if (!rel) return null
        const url = await readUserBinary(rel).catch(() => null)
        if (!url || !url.startsWith('data:image/')) return null
        const rawName = parsed.rest.split('/').pop() ?? parsed.rest
        let name = rawName
        try {
          name = decodeURIComponent(rawName)
        } catch {
          // Keep the raw segment when it is not valid percent-encoding
        }
        return { url, name }
      },
    })
    return () => setAliasImageView(null)
  }, [activeGoalId])

  // In-app hyperlinks and web chips open through the in-app browser tab (openWebTab)
  useEffect(() => {
    setWebLinkHandler(openWebTab)
    return () => setWebLinkHandler(null)
  }, [openWebTab])

  // All chip 'click to open' goes through this registry (message list and input do not know the store, see lib/docChip)
  useEffect(() => {
    setChipOpener(openChip)
    return () => setChipOpener(null)
  }, [openChip])

  // In-app opener for the 'sponsor list' in the top-bar 'sponsorship' (see lib/sponsorDoc)
  useEffect(() => {
    setSponsorsOpener(() => openTab({ kind: 'sponsors' }))
    return () => setSponsorsOpener(null)
  }, [openTab])

  // Fetch and playback jump for the video code block (```videos): register the host interface
  useEffect(() => {
    setVideoBlockHost({
      getVideoData: async (videoNodeUuid: string): Promise<VideoBlockData | null> => {
        const s = getLatest()
        const raw = cleanVideoNodeUuid(videoNodeUuid)
        const vNode = findVideoNode(s, raw)
        const videoId = vNode?.data.videoId ?? raw
        let video = (s.videos ?? []).find((v) => v.id === videoId)
        if (!video && !vNode && (s.videos ?? []).length === 1) {
          video = (s.videos ?? [])[0]
        }
        if (!video) return null

        try {
          const src = await resolveVideoSource(video.selection?.source ?? video.input, video.fields)
          let episodes: VideoEpisodeItem[] = []
          if (src.pages && src.pages.length > 0) {
            episodes = src.pages.map((p, idx) => ({
              page: typeof p.page === 'number' && p.page > 0 ? p.page : idx + 1,
              title: p.title,
              source: p.source,
              durationMs: p.durationMs,
            }))
          } else if (src.collection?.items && src.collection.items.length > 0) {
            episodes = src.collection.items.map((it, idx) => ({
              page: idx + 1,
              title: it.title,
              source: it.source,
              durationMs: it.durationMs,
            }))
          }
          return {
            videoTitle: src.title || video.title,
            pluginName: video.pluginName ?? video.pluginId,
            episodes,
          }
        } catch (err) {
          console.warn('[videosBlock] Failed to parse video episodes', err)
          return null
        }
      },
      onOpenEpisode: (videoNodeUuid: string, episode: VideoEpisodeItem) => {
        const s = getLatest()
        const raw = cleanVideoNodeUuid(videoNodeUuid)
        const vNode = findVideoNode(s, raw)
        const videoId = vNode?.data.videoId ?? raw
        const video =
          (s.videos ?? []).find((v) => v.id === videoId) ?? ((s.videos ?? []).length === 1 ? s.videos![0] : undefined)
        if (!video) return

        const nextSource = episode.source
        if (nextSource && nextSource !== (video.selection?.source ?? video.input)) {
          const updatedVideos = (s.videos ?? []).map((v) =>
            v.id === video.id
              ? {
                  ...v,
                  selection: { source: nextSource, title: episode.title },
                  progress: { source: nextSource, positionMs: 0, updatedAt: Date.now() },
                }
              : v,
          )
          set({ ...s, videos: updatedVideos })
        }
        openTab({ kind: 'video', videoId: video.id })
      },
    })
    return () => setVideoBlockHost(null)
  }, [getLatest, set, openTab])

  // File content read and jump for the source quote code block (```quote): unified target file parsing (see quoteTarget.ts)
  useEffect(() => {
    setQuoteBlockHost({
      readFile: async (rawPath: string): Promise<string | null> => {
        const s = getLatest()
        const resolved = await resolveQuoteTarget(s, rawPath)
        return resolved ? resolved.content : null
      },
      onOpenFile: async (rawPath: string, startLine?: number, endLine?: number) => {
        const s = getLatest()
        const resolved = await resolveQuoteTarget(s, rawPath)
        if (!resolved || !resolved.tabRef) {
          let disp = (rawPath ?? '').trim()
          try {
            if (disp.includes('%')) disp = decodeURIComponent(disp)
          } catch {}
          onToast(t('Referenced source file not found ({0})', disp || t('Unknown path')))
          return
        }

        // Compute the line location range and register a one-time locate request
        if (startLine && startLine >= 1) {
          const eLine = endLine && endLine >= startLine ? endLine : startLine
          const offsets = lineRangeToOffsets(resolved.content, startLine, eLine)

          let revealTargetKey: string | null = null
          if (resolved.tabRef.kind === 'local') {
            revealTargetKey = localRevealKey(resolved.tabRef.path)
          } else if (resolved.tabRef.kind === 'note') {
            revealTargetKey = nodeRevealKey(resolved.tabRef.nodeId, 'note', '')
          }

          if (revealTargetKey) {
            requestSourceReveal(revealTargetKey, offsets.start, offsets.end)
          }
        }

        openTab(resolved.tabRef, startLine ? 'source' : undefined)
      },
    })
    return () => setQuoteBlockHost(null)
  }, [getLatest, openTab, onToast])

  // AIQA inline Q&A block host: conversation context persists on the knowledge node (aiqaChats), without altering the document source
  useEffect(() => {
    setAiqaBlockHost({
      getActiveNodeId: () => {
        return docNode ? docNode.id : null
      },
      getNodeAiqaSession: (nodeId, blockId) => {
        const s = getLatest()
        const targetId = nodeId || docNode?.id
        const target = getNode(s, targetId ?? '')
        const chats = (target?.data as { aiqaChats?: Record<string, unknown> }).aiqaChats
        return (chats?.[blockId] as never) ?? null
      },
      saveNodeAiqaSession: (nodeId, blockId, session) => {
        const s = getLatest()
        const targetId = nodeId || docNode?.id
        if (!targetId) return
        const target = getNode(s, targetId)
        if (!target) return
        const chats = { ...((target.data as { aiqaChats?: Record<string, unknown> }).aiqaChats ?? {}) }
        if (!session || !session.messages || session.messages.length === 0) delete chats[blockId]
        else chats[blockId] = session
        const r = updateNodeInStore(s, targetId, {
          data: {
            ...target.data,
            aiqaChats: Object.keys(chats).length > 0 ? chats : undefined,
          },
        })
        if (r.ok) set(r.store)
      },
    })
    return () => setAiqaBlockHost(null)
  }, [getLatest, set, docNode])

  /*
      'Have the repairer fix it' on the plot error card: injected as a **workflow** (plot-fix
      in learn/workflows) — a hidden directive, one divider bar, not an ordinary user message.
      Error reason, character range, and fence source are precomputed and stuffed into
      {{placeholders}}; the range shares semantics with doc.replace's arguments, so the agent
      finishes in one round. The target is the current document's node — not the mentor tab
      currently active in the UI (the user may be viewing course A's document while the agent
      pane has course B open). Registry pattern matches setChipOpener above.
    */
  useEffect(() => {
    setPlotFixHandler(({ reason, source }) => {
      const node = docNode
      const convId = node ? resolveDisplayedConversation(getLatest(), node.goalId) : null
      if (!node || !convId) {
        onToast(t('This page has no matching tutor conversation, so it cannot be sent automatically'))
        return
      }
      /*
              Find this fence's [start, end) in the current document source: start points to the
              ```plot line start, end past the closing ```. If not found (document just edited, or
              this page is not a plain-text source), honestly return [0, 0); the directive tells the
              agent to locate with doc.find first — do not hand over a plausible-looking wrong range.
            */
      const content = docSource?.content ?? ''
      const range = findPlotFenceRange(content, source)
      agent.runWorkflow('plot-fix', {
        target: { goalId: node.goalId, nodeId: node.id, conversationId: convId },
        viaGroup: true,
        params: {
          nodeTitle: node.title,
          reason,
          path: nodePathOf(getLatest(), node.goalId, node.id),
          range: range ? `[${range.start}, ${range.end})` : '[0, 0) (could not locate automatically; the document may have just changed)',
          start: range ? range.start : 0,
          end: range ? range.end : 0,
          source,
        },
      })
      onToast(t('The error was handed to the workflow dispatcher and routed to the repair agent; see the roster tab.'))
    })
    return () => setPlotFixHandler(null)
  }, [docNode, getLatest, agent, onToast])
}
