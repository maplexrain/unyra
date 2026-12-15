/**
 * Declarative file entities and the reactive VFS type system.
 *
 * Core design philosophy:
 * 1. Plain file storage as the single source of truth;
 * 2. Declarative entity registry that eliminates path-matching if-else patches;
 * 3. In-memory cache + anti-echo queue (write-through + anti-echo) guarantee 0ms optimistic
 *    response and zero jitter;
 * 4. Automatic reverse-derivation of the system prompt (data manifest), eliminating the
 *    reconciliation cost between implementation and documentation.
 */

export type FileDataFormat = 'json' | 'text' | 'markdown' | 'yaml' | 'html' | 'binary'

export interface FileEntityParamDef {
  name: string
  description: string
  example?: string
}

export interface FileEntityDef<T = unknown> {
  /** Unique entity id, e.g. 'node-doc', 'node-meta', 'user-profile' */
  id: string
  /** Path pattern, supporting route parameters, e.g. 'docs/:goal/:title/:title.md' or 'docs/:goal/meta.json' */
  pattern: string
  /** File category: 'document' (plain document text) | 'data' (structured data file) */
  category: 'document' | 'data'
  /** Data format */
  format: FileDataFormat
  /** Chinese name, used for display and prompt generation */
  title: string
  /** Detailed usage description */
  description: string
  /** Default value generator (safe fallback when the file is missing or empty) */
  defaultValue: () => T
  /** If this is a data file holding a list, describes the shape and fields of list elements */
  itemShape?: string
  /** TypeScript / JSON Schema structure description (consumed by prompt generation) */
  typeDefinition?: string
  /** Parameter description */
  params?: FileEntityParamDef[]
}

/** Entity match result */
export interface EntityMatch<T = unknown> {
  entity: FileEntityDef<T>
  params: Record<string, string>
  normalizedPath: string
}

/** Transaction and change token */
export interface WriteContext {
  txId: string
  source: 'ui' | 'agent' | 'watcher' | 'vfs'
  path: string
  hash: string
  timestamp: number
}

/** File change notification event */
export interface FileChangeEvent<T = unknown> {
  path: string
  relativePath: string
  action: 'write' | 'edit' | 'delete' | 'create'
  content?: string
  data?: T
  entity?: FileEntityDef<T>
  params?: Record<string, string>
  source: 'ui' | 'agent' | 'watcher' | 'vfs'
  txId?: string
}

/** Subscription callback */
export type FileChangeCallback<T = unknown> = (event: FileChangeEvent<T>) => void
