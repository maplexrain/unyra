/**
 * Convert desktop channel messages (group + private) into the normalized mobile bubble model.
 *
 * Mobile does not render desktop components; instead every ChannelMessage variant (text, brief /
 * detail two-layer body, images, files, ask card, setting-change card, delivery ledger, extra
 * block, suggestions, streaming reply) is mapped to LinkChatMessage so older / newer message
 * shapes degrade to text instead of breaking the bubble list.
 */
import type { ChannelAskStatus, ChannelMessage, ConversationMessage, MessageFile, MessageImage } from '../../agent/types'
import type { LinkChatAsk, LinkChatFile, LinkChatImage, LinkChatMessage } from '../../../shared/link'
import { splitChatText } from '../../lib/chatText'
import { t } from '../../i18n'
import { getMobileAgentMembers, memberNameOf, type MobileAgentMember } from './roster'

export function normalizeImages(images?: MessageImage[]): LinkChatImage[] | undefined {
  if (!images?.length) return undefined
  return images.map((img) => ({
    id: img.id,
    rel: img.rel || '',
    name: img.name || 'image',
    mime: img.mime || 'image/*',
    bytes: img.bytes || 0,
    ...(img.width ? { width: img.width } : {}),
    ...(img.height ? { height: img.height } : {}),
  }))
}

export function normalizeFiles(files?: MessageFile[]): LinkChatFile[] | undefined {
  if (!files?.length) return undefined
  return files.map((file) => ({
    name: file.name || 'file',
    bytes: file.bytes || 0,
    ...(file.chars !== undefined ? { chars: file.chars } : {}),
    ...(file.binary ? { binary: true } : {}),
    ...(file.truncated ? { truncated: true } : {}),
  }))
}

function patchValueText(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function settingDetail(m: ChannelMessage): string | undefined {
  const setting = m.setting
  if (!setting) return undefined
  const lines: string[] = []
  const entries = Object.entries(setting.patch ?? {})
  if (entries.length) {
    lines.push(t('Changes'))
    for (const [key, value] of entries) lines.push(`· ${key}: ${patchValueText(value)}`)
  }
  if (setting.error) lines.push(`${t('Reason')}: ${setting.error}`)
  return lines.length ? lines.join('\n') : undefined
}

function askDetail(m: ChannelMessage): string | undefined {
  const ask = m.ask
  if (!ask) return undefined
  const blocks: string[] = []
  for (const q of ask.form.questions ?? []) {
    const options = (q.options ?? []).map((opt) => `  · ${opt.label}`).join('\n')
    blocks.push(options ? `${q.prompt}\n${options}` : q.prompt)
  }
  return blocks.length ? blocks.join('\n\n') : undefined
}

function normalizeAsk(m: ChannelMessage): LinkChatAsk | undefined {
  const ask = m.ask
  if (!ask) return undefined
  const form = ask.form
  return {
    id: ask.id,
    title: form.title?.trim() || t('Needs confirmation'),
    status: ask.status,
    ...(typeof ask.expiresAt === 'number' ? { expiresAt: ask.expiresAt } : {}),
    ...(typeof ask.openedAt === 'number' ? { openedAt: ask.openedAt } : {}),
    ...(typeof ask.settledAt === 'number' ? { settledAt: ask.settledAt } : {}),
    questions: (form.questions ?? []).map((q) => ({
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      options: (q.options ?? []).map((o) => ({ id: o.id, label: o.label })),
      ...(q.when ? { when: q.when } : {}),
      ...(typeof q.min === 'number' ? { min: q.min } : {}),
      ...(typeof q.max === 'number' ? { max: q.max } : {}),
      ...(typeof q.step === 'number' ? { step: q.step } : {}),
      ...(q.unit ? { unit: q.unit } : {}),
      ...(q.defaultValue !== undefined ? { defaultValue: q.defaultValue } : {}),
      ...(q.accept ? { accept: q.accept } : {}),
      ...(q.multipleFiles !== undefined ? { multipleFiles: q.multipleFiles } : {}),
      ...(typeof q.maxSizeMb === 'number' ? { maxSizeMb: q.maxSizeMb } : {}),
    })),
    ...(ask.answers?.length
      ? {
          answers: ask.answers.map((a) => ({
            id: a.id,
            type: a.type,
            prompt: a.prompt,
            ...(a.picked?.length ? { picked: a.picked } : {}),
            ...(a.pickedIds?.length ? { pickedIds: a.pickedIds } : {}),
            ...(a.other ? { other: a.other } : {}),
            ...(a.text ? { text: a.text } : {}),
            ...(typeof a.value === 'number' ? { value: a.value } : {}),
            ...(a.rangeValue ? { rangeValue: a.rangeValue } : {}),
            ...(a.files?.length
              ? { files: a.files.map((f) => ({ name: f.name, size: f.size, type: f.type })) }
              : {}),
          })),
        }
      : {}),
  }
}

function avatarIdFor(agents: readonly MobileAgentMember[], roleId: string | undefined): string | undefined {
  if (!roleId) return undefined
  return agents.find((a) => a.id === roleId)?.avatarId
}

function askBadge(status: ChannelAskStatus): string {
  if (status === 'answered') return t('Answered')
  if (status === 'cancelled') return t('Cancelled')
  if (status === 'expired') return t('Expired')
  return t('Needs confirmation')
}

export function formatChannelMessage(
  _chatId: string,
  m: ChannelMessage,
  agents: readonly MobileAgentMember[],
): LinkChatMessage {
  const isUser = m.from.kind === 'user'
  const senderName = isUser ? m.from.name?.trim() || t('User') : memberNameOf(agents, m.from.id, m.from.name)
  const parts = splitChatText(m.text ?? '')
  const brief = parts.brief.trim()
  const detail = parts.detail.trim()
  const images = normalizeImages(m.attachments?.images)
  const files = normalizeFiles(m.attachments?.files)
  const extra = m.extra?.text?.trim()
    ? {
        title: m.extra.title?.trim() || t('Additional content'),
        text: m.extra.text,
        ...(m.extra.format ? { format: m.extra.format } : {}),
      }
    : undefined
  const suggest = m.suggest?.map((s) => s.trim()).filter(Boolean)
  const roleAvatarId = isUser ? undefined : avatarIdFor(agents, m.from.id)

  const base: LinkChatMessage = {
    id: m.id,
    sender: isUser ? 'user' : 'agent',
    senderId: isUser ? 'user' : m.from.id || 'agent',
    senderName: senderName || t('Unknown member'),
    ...(isUser ? {} : { roleId: m.from.id }),
    ...(roleAvatarId ? { avatarId: roleAvatarId } : {}),
    ts: m.ts,
    kind: 'text',
    text: brief,
    ...(detail ? { detail } : {}),
    ...(m.title?.trim() ? { title: m.title.trim() } : {}),
    ...(images ? { images } : {}),
    ...(files ? { files } : {}),
    ...(suggest?.length ? { suggestions: suggest } : {}),
    ...(extra ? { extra } : {}),
  }

  if (m.setting) {
    const title = m.setting.moduleTitle?.trim() || t('Setting changed')
    return {
      ...base,
      kind: 'setting',
      title,
      badge: t('Setting changed'),
      status: m.setting.status,
      text: m.setting.description?.trim() || t('Settings updated'),
      detail: settingDetail(m),
    }
  }

  if (m.ask) {
    const title = m.ask.form.title?.trim() || t('Needs confirmation')
    const formDetail = askDetail(m)
    const chosenDetail = formDetail || detail
    return {
      ...base,
      kind: 'ask',
      title,
      badge: askBadge(m.ask.status),
      status: m.ask.status,
      text: brief || m.ask.form.questions?.[0]?.prompt || t('Please confirm the following'),
      ...(chosenDetail ? { detail: chosenDetail } : {}),
      ask: normalizeAsk(m),
    }
  }

  if (m.interactive) {
    // The mobile client has no sandboxed card runtime: keep the title/lead-in and say where to act.
    return {
      ...base,
      kind: 'text',
      title: m.interactive.title,
      text: m.interactive.description?.trim() || brief || t('Interactive card'),
      detail: t('Open this conversation on desktop to use the interactive card.'),
      ...(m.interactive.status === 'submitted'
        ? { badge: t('Submitted') }
        : m.interactive.status === 'cancelled'
          ? { badge: t('Cancelled') }
          : {}),
    }
  }

  if (m.delivery && (m.delivery.files?.length || m.delivery.sources?.length)) {
    return {
      ...base,
      kind: 'delivery',
      badge: m.workKind === 'discuss' ? t('Work discussion') : m.workKind === 'handoff' ? t('Capability handoff') : t('Work delivery'),
      delivery: {
        files: (m.delivery.files ?? []).map((f) => ({ path: f.path, action: f.action, ...(f.note ? { note: f.note } : {}) })),
        sources: (m.delivery.sources ?? []).map((s) => ({ title: s.title, url: s.url })),
      },
    }
  }

  return base
}

/** Legacy fallback for conversations that only carry thinking-layer messages (no channel log yet) */
export function formatLegacyMessage(
  roleId: string,
  roleName: string,
  msg: ConversationMessage,
): LinkChatMessage | null {
  if (msg.hidden) return null
  const text = msg.parts
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim()
  const images = normalizeImages(msg.images)
  const files = normalizeFiles(msg.files)
  if (!text && !images?.length && !files?.length) return null
  const isUser = msg.role === 'user'
  const roleAvatarId = isUser ? undefined : avatarIdFor(getMobileAgentMembers(), roleId)
  return {
    id: msg.id,
    sender: isUser ? 'user' : 'agent',
    senderId: isUser ? 'user' : roleId,
    senderName: isUser ? t('User') : roleName,
    ...(isUser ? {} : { roleId }),
    ...(roleAvatarId ? { avatarId: roleAvatarId } : {}),
    ts: msg.ts,
    kind: 'text',
    text,
    ...(images ? { images } : {}),
    ...(files ? { files } : {}),
  }
}

/** Text of the currently streaming assistant reply (text parts only; tool / thinking parts stay on desktop) */
export function liveTextOf(parts: ReadonlyArray<{ type: string; text?: string }> | undefined): string {
  if (!parts?.length) return ''
  return parts
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim()
}