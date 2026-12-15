/**
 * Shared types and directory conventions for external components.
 *
 * Unified directory: `users/<uid>/doc-design/*.tsx` (the relative path the renderer sees
 * for the current user is `doc-design/`). One component per file; the file declares its kind
 * with `export default { kind, ... }`:
 * - doc-component       document design layout component (```component fence)
 * - classroom-component classroom component (classroom.components)
 * - classroom-animation classroom animation (Anime.js keyframes)
 * - classroom-sound     classroom sound effect (WebAudio synthesis recipe)
 *
 * Files are real TSX and are not part of the Vite bundle; the renderer compiles them
 * dynamically to React components with Sucrase, hot-reloading after save (polling + in-app
 * write events).
 */
import type { ReactNode } from 'react'

export const EXTERNAL_MODULES_DIR = 'doc-design'

/** Unified props handed to React components; document components use slots, classroom components use content / props. */
export interface ExternalComponentProps {
  tag?: string
  content?: string
  attrs?: Record<string, string>
  props?: Record<string, string>
  slots?: Record<string, string>
  /** Raw parsed node for document components, so custom components can read slot attributes */
  node?: unknown
}

export type ExternalModuleKind =
  | 'doc-component'
  | 'classroom-component'
  | 'classroom-animation'
  | 'classroom-sound'

export interface ExternalModuleRecord {
  kind: ExternalModuleKind
  /** Unique id / tag / verb / name declared in the file */
  id: string
  /** Relative to the current user directory: doc-design/xxx.tsx */
  file: string
  /** File name (without directory), used for deletion and display */
  fileName: string
  /** Source code, shown directly in the settings page source view */
  source: string
  /** Compiled export object; field shape is interpreted by each registry */
  def: Record<string, unknown>
  /** Compile success timestamp (ms) */
  loadedAt: number
}

export interface ExternalModuleError {
  fileName: string
  message: string
}

/** Document component file export: metadata + React component */
export interface ExternalDocComponentDef {
  kind: 'doc-component'
  id?: string
  tag: string
  name?: string
  description?: string
  category?: string
  slots?: Array<{ name: string; description: string; required?: boolean }>
  attrs?: Array<{ name: string; description: string; type?: string; default?: string }>
  /** Declare explicitly which slots / attributes parse text as Markdown; undeclared ones are plain text */
  markdown?: string[]
  /** Declare explicitly which slots / attributes render text as math formulas */
  math?: string[]
  example?: string
  /** Recommended: a real React component */
  component: (props: ExternalComponentProps) => ReactNode
}

/** Classroom component file export: metadata + React component */
export interface ExternalClassroomComponentDef {
  kind: 'classroom-component'
  tag: string
  name?: string
  description?: string
  category?: 'layout' | 'content' | 'interactive' | 'visual'
  defaultProps?: Record<string, string>
  example?: string
  component: (props: ExternalComponentProps) => ReactNode
}

/** Classroom animation file export: keyframes straight for Anime.js */
export interface ExternalClassroomAnimationDef {
  kind: 'classroom-animation'
  verb: string
  name?: string
  description?: string
  keyframes?: Record<string, unknown> | Array<Record<string, unknown>>
  duration?: number
  easing?: string
  recommendedSfx?: string
  example?: string
}

/** Classroom sound file export: play(v, kit), where kit provides the tone / noise two synthesis primitives */
export interface ExternalClassroomSoundDef {
  kind: 'classroom-sound'
  name: string
  label?: string
  description?: string
  category?: 'transition' | 'accent' | 'rhythm' | 'feedback'
  mood?: string
  use?: string
  recommended?: boolean
  defaultDuration?: number
  play: (voice: unknown, kit: { tone: (opts: unknown) => void; noise: (opts: unknown) => void }) => void
}
