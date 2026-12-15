// This package's package.json points its type entry at the uncompiled src/index.ts,
// which trips the project's noUnusedLocals check; this declaration file replaces its types.
import type { KatexOptions } from 'katex'
import type { MarkedExtension } from 'marked'

export interface MarkedKatexOptions extends KatexOptions {
  nonStandard?: boolean
}

declare function markedKatex(options?: MarkedKatexOptions): MarkedExtension

export default markedKatex
