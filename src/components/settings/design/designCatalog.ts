/**
 * Settings → Design: unified view model for the four resource libraries.
 *
 * Doc components, class components, class animations, class sounds were spread across three
 * pages; the design page only knows this single `DesignItem` list. Built-in items are
 * read-only; external items carry a file (doc-design/*.tsx) editable in the app's file tab.
 */
import {
  listDocumentComponents,
  type DocumentComponentDef,
} from '../../../lib/componentBlock'
import {
  listClassroomAnimations,
  listClassroomComponents,
  type ClassroomAnimationDef,
  type ClassroomComponentDef,
} from '../../../learn/classroom/registry'
import { listSfx } from '../../../learn/classroom/sfx/sfxLibrary'
import type { SfxMeta } from '../../../learn/classroom/sfx/sfxLibrary'
import { t } from '../../../i18n'

export type DesignKind = 'doc' | 'classroom-component' | 'classroom-animation' | 'classroom-sound'

export interface DesignItem {
  kind: DesignKind
  id: string
  name: string
  tag: string
  description: string
  source: 'builtin' | 'external'
  file?: string
  example: string
  doc?: DocumentComponentDef
  component?: ClassroomComponentDef
  animation?: ClassroomAnimationDef
  sound?: SfxMeta
}

function matches(item: DesignItem, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (
    item.name.toLowerCase().includes(q) ||
    item.tag.toLowerCase().includes(q) ||
    item.description.toLowerCase().includes(q) ||
    (item.file ?? '').toLowerCase().includes(q)
  )
}

function externalFirst<T extends { source: 'builtin' | 'external' }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.source !== b.source) return a.source === 'external' ? -1 : 1
    return 0
  })
}

export function buildDesignItems(kind: DesignKind, query = ''): DesignItem[] {
  if (kind === 'doc') {
    return externalFirst(listDocumentComponents()).map((doc) => ({
      kind,
      id: doc.id,
      name: t(doc.name),
      tag: doc.tag,
      description: t(doc.description),
      source: doc.source,
      file: doc.file,
      example: t(doc.example),
      doc,
    })).filter((item) => matches(item, query))
  }

  if (kind === 'classroom-component') {
    return externalFirst(listClassroomComponents()).map((component) => ({
      kind,
      id: component.tag,
      name: t(component.name),
      tag: component.tag,
      description: t(component.description),
      source: component.source,
      file: component.file,
      example: t(component.example),
      component,
    })).filter((item) => matches(item, query))
  }

  if (kind === 'classroom-animation') {
    return externalFirst(listClassroomAnimations()).map((animation) => ({
      kind,
      id: animation.verb,
      name: t(animation.name),
      tag: animation.verb,
      description: t(animation.description),
      source: animation.source,
      file: animation.file,
      example: t(animation.example),
      animation,
    })).filter((item) => matches(item, query))
  }

  const soundItems: DesignItem[] = listSfx().map((sound) => ({
    kind: 'classroom-sound',
    id: sound.name,
    name: t(sound.label),
    tag: sound.name,
    description: [sound.mood, sound.use].filter(Boolean).map((s) => t(s)).join(' · '),
    source: sound.source === 'external' ? 'external' : 'builtin',
    file: sound.file,
    example: '',
    sound,
  }))
  return externalFirst(soundItems).filter((item) => matches(item, query))
}

export function designKindLabel(kind: DesignKind): string {
  return {
    doc: 'Doc components',
    'classroom-component': 'Classroom components',
    'classroom-animation': 'Classroom animations',
    'classroom-sound': 'Classroom sounds',
  }[kind]
}

export function designKindShort(kind: DesignKind): string {
  return {
    doc: 'Doc',
    'classroom-component': 'Component',
    'classroom-animation': 'Animation',
    'classroom-sound': 'Sound',
  }[kind]
}
