/**
 * video (video node) — the goal × video binding declaration; it may be free-standing or
 * attached under a document / outline.
 *
 * `confirmed` is the backward-compatibility dividing line: after the user confirms the
 * source, changing `input` again means swapping the clip and is rejected outright (to
 * swap the clip, create a new node).
 */

import type { NodeKindSpec, VideoData } from '../types'
import { CARD_W, CARD_H } from '../canvasMetrics'
import { isRecord } from './shared'

function toData(raw: unknown, prev: VideoData | null): VideoData {
  const src = isRecord(raw) ? raw : {}
  const videoId = src.videoId === null ? null : typeof src.videoId === 'string' ? src.videoId : (prev?.videoId ?? null)
  return {
    videoId,
    input: typeof src.input === 'string' ? src.input : (prev?.input ?? ''),
    ...(src.titleCustomized === true || prev?.titleCustomized ? { titleCustomized: true } : {}),
    ...(src.confirmed === true || prev?.confirmed ? { confirmed: true } : {}),
  }
}

export const videoKind: NodeKindSpec<'video'> = {
  kind: 'video',
  label: '视频',

  createData(input) {
    // Empty shells are allowed: a video card dragged out on canvas starts as an empty 'source to fill' card, and is confirmed after the source identity is entered.
    return { ok: true, data: toData(input, null) }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'video 的 data 必须是对象' }
    const next = toData(patch.data, prev.data)
    if (prev.data.confirmed && typeof patch.data.input === 'string' && patch.data.input !== prev.data.input) {
      return { ok: false, error: '这个视频已经确认过来源，input 不能再改；要换片请新建视频节点' }
    }
    return { ok: true, data: next }
  },

  agentDoc: {
    summary: '视频节点——目标 × 视频的绑定；confirmed 之后 input 冻结。',
    createFields: 'title、data.input（链接 / 插件输入）、data.videoId（可选）',
    updateFields: 'title、data.input（仅未确认时）、data.videoId',
  },

  toAgentView(node) {
    return {
      uuid: node.id,
      kind: node.kind,
      title: node.title,
      input: node.data.input,
      videoId: node.data.videoId,
      confirmed: !!node.data.confirmed,
    }
  },

  canvas: {
    width: CARD_W,
    measureHeight() {
      return CARD_H
    },
    present(node, ctx) {
      const video = node.data.videoId ? ctx.videoOf?.(node.data.videoId) : null
      const confirmed = !!node.data.confirmed
      return {
        title: node.title || video?.title || '未命名视频',
        subtitle: node.data.input || video?.input || '',
        ...(confirmed || video ? {} : { blank: true }),
        video: {
          videoId: node.data.videoId ?? null,
          input: node.data.input ?? '',
          confirmed,
        },
      }
    },
  },
}

