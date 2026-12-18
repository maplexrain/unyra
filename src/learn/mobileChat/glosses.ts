/**
 * Mobile gloss / knowledge-base reader: flattens the selected goal's `store.knowledge` entries
 * into a mobile-friendly DTO. Mirrors the desktop KnowledgeBasePage read rules: one entry per
 * annotation, its glosses sorted in stored order, thread turns copied for follow-up display.
 */
import type {
  LinkGloss,
  LinkGlossEntry,
  LinkGlossKind,
  LinkGlossSource,
  LinkGlossTurn,
} from '../../../shared/link'
import type { GoalKnowledgeItem } from '../types/knowledge'
import type { Annotation, Gloss } from '../types/node'
import type { LearnStore } from '../types'
import { shownGlossOf } from '../annotationModel'

function kindOf(gloss: Gloss): LinkGlossKind {
  return gloss.kind === 'sentence' ? 'sentence' : 'word'
}

function sourceOf(gloss: Gloss): LinkGlossSource {
  return gloss.source === 'manual' ? 'manual' : 'ai'
}

function toLinkGloss(gloss: Gloss): LinkGloss {
  const thread: LinkGlossTurn[] = (gloss.thread ?? []).map((turn) => ({
    role: turn.role === 'user' ? 'user' : 'assistant',
    content: typeof turn.content === 'string' ? turn.content : '',
    at: Number(turn.at ?? 0),
  }))
  return {
    id: String(gloss.id ?? ''),
    body: typeof gloss.body === 'string' ? gloss.body : '',
    kind: kindOf(gloss),
    source: sourceOf(gloss),
    ...(typeof gloss.createdAt === 'number' ? { createdAt: gloss.createdAt } : {}),
    thread,
  }
}

function toEntry(item: GoalKnowledgeItem, annotation: Annotation): LinkGlossEntry {
  const createdAt = Number(item.createdAt ?? annotation.createdAt ?? 0)
  const updatedAt = Number(item.updatedAt ?? annotation.createdAt ?? createdAt)
  const shown = shownGlossOf(annotation)
  const glosses = Array.isArray(annotation.glosses) && annotation.glosses.length
    ? annotation.glosses
    : shown
      ? [shown]
      : []
  return {
    id: String(item.id),
    term: annotation.term?.trim() || item.term?.trim() || '',
    annotationId: String(annotation.id ?? item.id),
    ...(item.sourceNodeId ? { sourceNodeId: item.sourceNodeId } : {}),
    ...(item.sourceTitle ? { sourceTitle: item.sourceTitle } : {}),
    createdAt,
    updatedAt,
    ...(shown?.id ? { primaryGlossId: shown.id } : {}),
    glosses: glosses.map(toLinkGloss),
  }
}

export function listMobileGlosses(store: LearnStore, goalId: string): LinkGlossEntry[] {
  const items = store.knowledge?.[goalId] ?? []
  return items
    .filter((item): item is GoalKnowledgeItem & { annotation: Annotation } => Boolean(item.annotation))
    .map((item) => toEntry(item, item.annotation))
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt)
}