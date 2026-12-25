/**
 * video (video node) — the goal × video binding declaration; it may be free-standing or
 * attached under a document / outline.
 *
 * `confirmed` is the backward-compatibility dividing line: after the user confirms the
 * source, changing `input` again means swapping the clip and is rejected outright (to
 * swap the clip, create a new node).
 */

import type { NodeKindSpec, VideoData } from '../types'
import { t } from '../../../i18n'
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
  label: 'Video',

  createData(input) {
    // Empty shells are allowed: a video card dragged out on canvas starts as an empty 'source to fill' card, and is confirmed after the source identity is entered.
    return { ok: true, data: toData(input, null) }
  },

  validateUpdate(prev, patch) {
    if (patch.data === undefined) return { ok: true }
    if (!isRecord(patch.data)) return { ok: false, error: 'video data must be an object' }
    const next = toData(patch.data, prev.data)
    if (prev.data.confirmed && typeof patch.data.input === 'string' && patch.data.input !== prev.data.input) {
      return { ok: false, error: 'This video source is already confirmed; input cannot change — create a new video node to switch videos' }
    }
    return { ok: true, data: next }
  },

  agentDoc: {
    summary: 'Video node — binding of goal × video; input freezes after confirmed.',
    createFields: 'title, data.input (link / plugin input), data.videoId (optional)',
    updateFields: 'title, data.input (only before confirmation), data.videoId',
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
        title: node.title || video?.title || t('Untitled video'),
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

