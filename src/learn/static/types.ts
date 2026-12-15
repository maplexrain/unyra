/** This file owns: asset-library data shapes — one asset (StaticResource), whether it is text or binary, and 'which document references it' (ResourceRef). */

/**
 * Only two asset types.
 *
 * This coarse 'text / binary' split is for **behavior**: text can read and edit
 * content (write back the file after edit), binary's metadata (name, description) can
 * change but content cannot. The UI decides whether to offer 'edit' based on this.
 * Finer types (image / PDF / audio) derive mime from extension, no separate field
 * stored — storing one means maintaining it, and it can be fully derived from ext.
 */
export type ResourceType = 'text' | 'binary'

/** One asset. Fields map one-to-one to the keys in the manifest file (the manifest is for humans; key names are not rewritten). */
export interface StaticResource {
  /** Identifier, which is also the file name on disk (without extension) */
  uuid: string
  /** Display name: original filename minus extension; pasted images get 'Pasted image N' */
  name: string
  /** Extension, lowercase, without dot; file is `{uuid}.{ext}` */
  ext: string
  type: ResourceType
  /** One-line description (written by the Agent or user in the UI), may be empty */
  description: string
  /** Upload date */
  createdAt: number
  /** Modification date: changes on content edit, rename, or description edit */
  updatedAt: number
  bytes: number
  /** Image caption or alt description (provided by see or res on ingest) */
  caption?: string
  /** Sort order (provided by see or res on ingest, e.g. 1, 2, 3) */
  order?: number
  /**
   * Content fingerprint (SHA-256 hex; falls back to fnv1a-… when the environment does
   * not support it).
   *
   * Used to **avoid storing the same content twice**: re-storing an image with the
   * same content computes it first; if an existing asset in the same goal matches, that
   * entry is reused directly (uuid unchanged, file not rewritten). Legacy manifests
   * lack this item; read back as an empty string (then it does not participate in
   * de-dup, other fields unaffected).
   */
  hash: string
}

/** One reference: which document, at which location, references this asset */
export interface ResourceRef {
  nodeId: string
  /** Node's readable path (e.g. 'Limits/Squeeze Theorem') */
  path: string
  title: string
  /** Document that references it */
  doc: 'teaching' | 'note'
  docLabel: string
  /** Occurrence count */
  count: number
  /** Reference occurred in another goal (cross-goal references are allowed but worth flagging) */
  foreign: boolean
}
