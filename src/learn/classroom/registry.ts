/**
 * Classroom component / effect / sound registry (Classroom Registry).
 *
 * Built-ins are in builtinCatalog and sfxLibrary; external items are uniformly
 * external TSX files in the user directory `doc-design/*.tsx` (dynamically loaded by
 * lib/externalModules, hot-updated after save), no longer written to localStorage.
 *
 * One file declares one kind:
 * - classroom-component: React component
 * - classroom-animation: Anime.js keyframes
 * - classroom-sound: a WebAudio synth recipe of play(v, kit)
 */
import {
  classroomAnimationTemplate,
  classroomComponentTemplate,
  classroomSoundTemplate,
  deleteExternalModuleFile,
  externalModuleFileName,
  externalModuleSeed,
  getExternalModule,
  listExternalModules,
  subscribeExternalModules,
  writeExternalModuleFile,
  type ExternalClassroomAnimationDef,
  type ExternalClassroomComponentDef,
  type ExternalClassroomSoundDef,
} from '../../lib/externalModules'

export interface ClassroomComponentDef {
  tag: string
  name: string
  description: string
  category: 'layout' | 'content' | 'interactive' | 'visual' | 'custom'
  source: 'builtin' | 'external' | 'plugin'
  defaultProps?: Record<string, string>
  example: string
  /** External component: the React component actually rendered */
  component?: ExternalClassroomComponentDef['component']
  /** External TSX file (relative to the current user directory) */
  file?: string
  createdAt?: number
}

export interface ClassroomAnimationDef {
  verb: string
  name: string
  description: string
  category?: 'entrance' | 'focus' | 'motion' | 'data'
  recommendedSfx?: string
  source: 'builtin' | 'external'
  keyframes?: Record<string, unknown> | Array<Record<string, unknown>>
  duration?: number
  easing?: string
  example: string
  file?: string
  createdAt?: number
}

export interface ClassroomSoundDef {
  name: string
  label: string
  category: 'transition' | 'accent' | 'rhythm' | 'feedback'
  mood: string
  use: string
  description?: string
  recommended?: boolean
  defaultDuration?: number
  source: 'builtin' | 'external'
  file?: string
  play: (voice: unknown, kit: { tone: (opts: unknown) => void; noise: (opts: unknown) => void }) => void
}

export { BUILTIN_COMPONENTS, BUILTIN_ANIMATIONS } from './builtinCatalog'
import { BUILTIN_COMPONENTS, BUILTIN_ANIMATIONS } from './builtinCatalog'
import { getPluginClassroomComponent } from './pluginRegistry'

type Listener = () => void
const listeners = new Set<Listener>()

function notify(): void {
  for (const fn of listeners) {
    try {
      fn()
    } catch {}
  }
}

subscribeExternalModules(notify)

/** Subscribe to classroom registry changes (external TSX hot update counts) */
export function subscribeClassroomRegistry(cb: Listener): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

function externalComponents(): ClassroomComponentDef[] {
  return listExternalModules('classroom-component').map((record) => {
    const raw = record.def as unknown as ExternalClassroomComponentDef
    return {
      tag: String(raw.tag ?? record.id),
      name: String(raw.name ?? raw.tag ?? record.id),
      description: String(raw.description ?? 'Externally registered component'),
      category: (raw.category ?? 'custom') as ClassroomComponentDef['category'],
      source: 'external' as const,
      defaultProps: raw.defaultProps,
      example: String(raw.example ?? `<${String(raw.tag ?? record.id)}>\n  <div>Content</div>\n</${String(raw.tag ?? record.id)}>`),
      component: typeof raw.component === 'function' ? raw.component : undefined,
      file: record.file,
      createdAt: record.loadedAt,
    }
  })
}

function externalAnimations(): ClassroomAnimationDef[] {
  return listExternalModules('classroom-animation').map((record) => {
    const raw = record.def as unknown as ExternalClassroomAnimationDef
    return {
      verb: String(raw.verb ?? record.id),
      name: String(raw.name ?? raw.verb ?? record.id),
      description: String(raw.description ?? 'Externally registered animation'),
      recommendedSfx: raw.recommendedSfx || undefined,
      source: 'external' as const,
      keyframes: raw.keyframes,
      duration: raw.duration || 600,
      easing: raw.easing || 'easeOutQuad',
      example: String(raw.example ?? `<div data-anim="${String(raw.verb ?? record.id)}">${String(raw.name ?? raw.verb ?? record.id)}</div>`),
      file: record.file,
      createdAt: record.loadedAt,
    }
  })
}

function externalSounds(): ClassroomSoundDef[] {
  return listExternalModules('classroom-sound').map((record) => {
    const raw = record.def as unknown as ExternalClassroomSoundDef
    return {
      name: String(raw.name ?? record.id),
      label: String(raw.label ?? raw.name ?? record.id),
      category: (['transition', 'accent', 'rhythm', 'feedback'].includes(String(raw.category))
        ? raw.category
        : 'feedback') as ClassroomSoundDef['category'],
      mood: String(raw.mood ?? 'Custom'),
      use: String(raw.use ?? 'Custom usage'),
      description: String(raw.description ?? ''),
      recommended: Boolean(raw.recommended),
      defaultDuration: raw.defaultDuration,
      source: 'external' as const,
      file: record.file,
      play: raw.play,
    }
  })
}

/** Query all registered teaching components (built-in and external) */
export type ListedClassroomComponent = Omit<ClassroomComponentDef, 'source'> & {
  source: 'builtin' | 'external'
}

export function listClassroomComponents(filter?: {
  source?: 'builtin' | 'external'
  query?: string
}): ListedClassroomComponent[] {
  let list = [...BUILTIN_COMPONENTS, ...externalComponents()]

  if (filter?.source) {
    list = list.filter((c) => c.source === filter.source)
  }
  if (filter?.query && filter.query.trim()) {
    const q = filter.query.trim().toLowerCase()
    list = list.filter(
      (c) =>
        c.tag.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q),
    )
  }
  return list as ListedClassroomComponent[]
}

/** Query all registered effects (built-in and external) */
export function listClassroomAnimations(filter?: {
  source?: 'builtin' | 'external'
  query?: string
}): ClassroomAnimationDef[] {
  let list = [...BUILTIN_ANIMATIONS, ...externalAnimations()]

  if (filter?.source) {
    list = list.filter((a) => a.source === filter.source)
  }
  if (filter?.query && filter.query.trim()) {
    const q = filter.query.trim().toLowerCase()
    list = list.filter(
      (a) =>
        a.verb.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q),
    )
  }
  return list
}

/** Get a single component definition */
export function getClassroomComponent(tag: string): ClassroomComponentDef | undefined {
  const cleanTag = tag.trim().toLowerCase()
  return (
    BUILTIN_COMPONENTS.find((c) => c.tag.toLowerCase() === cleanTag) ||
    externalComponents().find((c) => c.tag.toLowerCase() === cleanTag) ||
    getPluginClassroomComponent(cleanTag)
  )
}

/** Get a single effect definition */
export function getClassroomAnimation(verb: string): ClassroomAnimationDef | undefined {
  const cleanVerb = verb.trim().toLowerCase()
  return (
    BUILTIN_ANIMATIONS.find((a) => a.verb.toLowerCase() === cleanVerb) ||
    externalAnimations().find((a) => a.verb.toLowerCase() === cleanVerb)
  )
}

/** Get an external sound (built-ins still come from sfxLibrary; external wins on name collision, decided by the engine) */
export function getExternalClassroomSound(name: string): ClassroomSoundDef | undefined {
  const clean = name.trim().toLowerCase()
  return externalSounds().find((s) => s.name.toLowerCase() === clean)
}

export function listExternalClassroomSounds(filter?: { query?: string }): ClassroomSoundDef[] {
  let list = externalSounds()
  if (filter?.query?.trim()) {
    const q = filter.query.trim().toLowerCase()
    list = list.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.label.toLowerCase().includes(q) ||
        s.description?.toLowerCase().includes(q),
    )
  }
  return list
}

/** Register an external custom teaching component (write doc-design/classroom-component--<tag>.tsx) */
export async function registerClassroomComponent(def: {
  tag: string
  name: string
  description: string
  category?: ClassroomComponentDef['category']
  defaultProps?: Record<string, string>
  example?: string
  source?: string
}): Promise<{ ok: boolean; message?: string; file?: string }> {
  const cleanTag = def.tag.trim().toLowerCase()
  if (!cleanTag.startsWith('ui-') && !cleanTag.startsWith('x-')) {
    return { ok: false, message: 'Component tag must start with ui- or x-, e.g. ui-experiment' }
  }
  if (BUILTIN_COMPONENTS.some((c) => c.tag.toLowerCase() === cleanTag)) {
    return { ok: false, message: `Cannot override built-in component: <${cleanTag}>` }
  }

  const source =
    def.source ??
    classroomComponentTemplate({
      tag: cleanTag,
      name: def.name.trim() || cleanTag,
      description: def.description.trim() || 'Externally registered component',
      category: def.category === 'custom' ? 'visual' : def.category,
      defaultProps: def.defaultProps,
      example: def.example,
    })
  const written = await writeExternalModuleFile(externalModuleFileName('classroom-component', cleanTag), source)
  if (!written.ok) return { ok: false, message: written.error, file: written.file }
  return { ok: true, message: `Registered component <${cleanTag}> (${written.file})`, file: written.file }
}

/** Register an external custom animation (write doc-design/classroom-animation--<verb>.tsx) */
export async function registerClassroomAnimation(def: {
  verb: string
  name: string
  description: string
  keyframes?: Record<string, unknown> | Array<Record<string, unknown>>
  duration?: number
  easing?: string
  recommendedSfx?: string
  example?: string
  source?: string
}): Promise<{ ok: boolean; message?: string; file?: string }> {
  const cleanVerb = def.verb.trim()
  if (!cleanVerb) {
    return { ok: false, message: 'Animation verb name cannot be empty' }
  }
  if (BUILTIN_ANIMATIONS.some((a) => a.verb.toLowerCase() === cleanVerb.toLowerCase())) {
    return { ok: false, message: `Cannot override built-in animation: ${cleanVerb}` }
  }

  const source =
    def.source ??
    classroomAnimationTemplate({
      verb: cleanVerb,
      name: def.name.trim() || cleanVerb,
      description: def.description.trim() || 'Externally registered animation',
      keyframes: def.keyframes,
      duration: def.duration,
      easing: def.easing,
      recommendedSfx: def.recommendedSfx,
      example: def.example,
    })
  const written = await writeExternalModuleFile(externalModuleFileName('classroom-animation', cleanVerb), source)
  if (!written.ok) return { ok: false, message: written.error, file: written.file }
  return { ok: true, message: `Registered animation ${cleanVerb} (${written.file})`, file: written.file }
}

/** Register an external custom sound (write doc-design/classroom-sound--<name>.tsx) */
export async function registerClassroomSound(def: {
  name: string
  label: string
  description: string
  category?: ClassroomSoundDef['category']
  mood?: string
  use?: string
  defaultDuration?: number
  recommended?: boolean
  source?: string
}): Promise<{ ok: boolean; message?: string; file?: string }> {
  const cleanName = def.name.trim()
  if (!cleanName) return { ok: false, message: 'Sound name cannot be empty' }
  if (!/^[a-zA-Z0-9_-]+$/.test(cleanName)) {
    return { ok: false, message: 'Sound name may contain only letters, digits, underscores, and hyphens' }
  }
  if (getExternalClassroomSound(cleanName)) {
    return { ok: false, message: `Sound already exists: ${cleanName}` }
  }

  const source =
    def.source ??
    classroomSoundTemplate({
      name: cleanName,
      label: def.label.trim() || cleanName,
      description: def.description.trim() || 'Externally registered sound',
      category: def.category,
      mood: def.mood,
      use: def.use,
      defaultDuration: def.defaultDuration,
      recommended: def.recommended,
    })
  const written = await writeExternalModuleFile(externalModuleFileName('classroom-sound', cleanName), source)
  if (!written.ok) return { ok: false, message: written.error, file: written.file }
  return { ok: true, message: `Registered sound ${cleanName} (${written.file})`, file: written.file }
}

/** Create a classroom component template file directly (unique tag + runnable template); the caller opens the source to edit. */
export async function createClassroomComponentFile(): Promise<{ ok: boolean; message?: string; file?: string }> {
  const tag = externalModuleSeed('ui-new').toLowerCase()
  return registerClassroomComponent({
    tag,
    name: 'Untitled classroom component',
    description: 'Edit tag / name / component directly in this TSX file; hot-reloads on save.',
  })
}

/** Create a classroom animation template file directly (unique verb + Anime.js keyframes). */
export async function createClassroomAnimationFile(): Promise<{ ok: boolean; message?: string; file?: string }> {
  const verb = externalModuleSeed('new').toLowerCase()
  return registerClassroomAnimation({
    verb,
    name: 'Untitled classroom animation',
    description: 'Edit verb / keyframes / duration directly in this TSX file; hot-reloads on save.',
  })
}

/** Create a classroom sound template file directly (unique name + play(v, kit) template). */
export async function createClassroomSoundFile(): Promise<{ ok: boolean; message?: string; file?: string }> {
  const name = externalModuleSeed('sound').toLowerCase()
  return registerClassroomSound({
    name,
    label: 'Untitled classroom sound',
    description: 'Edit the play(v, kit) synthesis parameters directly in this TSX file; hot-reloads on save.',
  })
}

/** Deregister an external custom component */
export async function unregisterClassroomComponent(tag: string): Promise<boolean> {  const record = getExternalModule('classroom-component', tag)
  if (!record) return false
  const res = await deleteExternalModuleFile(record.fileName)
  return res.ok
}

/** Deregister an external custom animation */
export async function unregisterClassroomAnimation(verb: string): Promise<boolean> {
  const record = getExternalModule('classroom-animation', verb)
  if (!record) return false
  const res = await deleteExternalModuleFile(record.fileName)
  return res.ok
}

/** Deregister an external custom sound */
export async function unregisterClassroomSound(name: string): Promise<boolean> {
  const record = getExternalModule('classroom-sound', name)
  if (!record) return false
  const res = await deleteExternalModuleFile(record.fileName)
  return res.ok
}
