import type { LearnStore } from '../../types'

export function resolveStaticRel(
  rel: string | undefined,
  goalId: string,
  resources: LearnStore['resources'],
): string | undefined {
  if (!rel) return rel
  if (rel.startsWith('docs/') && rel.includes('/static/')) {
    const name = rel.split('/').pop()
    return name ? 'goals/' + goalId + '/static/' + name : rel
  }
  const uuid = rel.startsWith('moji:static/')
    ? rel.slice('moji:static/'.length).split('/')[0].split('.').slice(0, -1).join('.')
    : rel.includes('/') ? '' : rel.split('.')[0]
  if (!uuid) return rel
  const hit = (resources[goalId] ?? []).find((r) => r.uuid === uuid)
  return hit ? `goals/${goalId}/static/${hit.uuid}${hit.ext ? '.' + hit.ext : ''}` : rel
}

export function fixStaticRefs(store: LearnStore): LearnStore {
  const uuidOf = (rel?: string): string => {
    if (!rel) return ''
    const base = rel.split('/').pop() ?? rel
    if (rel.startsWith('moji:static/')) return base.split('.')[0] ?? ''
    return base.split('.')[0] ?? ''
  }
  const fixImage = (img: { id: string; rel?: string; name?: string; mime?: string; bytes?: number; hash?: string }, goalId: string) => {
    const rel = resolveStaticRel(img.rel, goalId, store.resources) ?? img.rel
    const hit = (store.resources[goalId] ?? []).find((r) => r.uuid === uuidOf(img.rel))
    if (!hit) return rel === img.rel ? img : { ...img, rel }
    return {
      ...img,
      rel,
      name: hit.name || img.name,
      ...(hit.ext ? { mime: `image/${hit.ext}` } : {}),
      ...(hit.bytes ? { bytes: hit.bytes } : {}),
    }
  }
  const fixAtt = (f: { rel?: string; name?: string; mime?: string; bytes?: number }, goalId: string) => {
    const rel = resolveStaticRel(f.rel, goalId, store.resources) ?? f.rel
    const hit = (store.resources[goalId] ?? []).find((r) => r.uuid === uuidOf(f.rel))
    if (!hit) return rel === f.rel ? f : { ...f, rel }
    return { ...f, rel, name: hit.name || f.name, ...(hit.bytes ? { bytes: hit.bytes } : {}) }
  }
  const conversations = store.conversations.map((conv) => {
    const goalId = conv.goalId ?? ''
    const messages = conv.messages.map((msg) => ({
      ...msg,
      ...(msg.images ? { images: msg.images.map((img) => fixImage(img, goalId)) } : {}),
      ...(msg.files ? { files: msg.files.map((f) => fixAtt(f, goalId)) } : {}),
    }))
    const channels = conv.channels?.map((ch) => ({
      ...ch,
      ...(ch.attachments?.images ? { attachments: { ...ch.attachments, images: ch.attachments.images.map((img) => fixImage(img, goalId)) } } : {}),
    }))
    return { ...conv, messages, ...(channels ? { channels } : {}) }
  }) as LearnStore['conversations']
  return { ...store, conversations }
}

