/**
 * Goal-level asset library: files under \`{goal}/static/\`, plus a \`manifest.json\` manifest.
 *
 * Why it exists: attachments, illustrations, and external assets used to have only 'the one in
 * the chat bubble' (see learn/images), tied to a single message — they could not be referenced
 * in documents, reused, and vanished when the message was deleted. The library raises files
 * from 'attachment on a message' to **goal-level assets**:
 *
 * \`\`\`
 * {goal}/static/
 *   manifest.json              asset manifest (uuid/name/extension/type/description/date/size)
 *   3f2a1b…-….png              the file itself; the file name is the uuid (original extension kept)
 * \`\`\`
 *
 * Decisions:
 * - **File name uses the uuid, not the original title**. Same-name files no longer overwrite
 *   each other, duplicates need no numbering, and renaming touches no file — all that trouble
 *   goes away; the display name lives in the manifest, so a rename is editing one JSON line.
 *   The extension is kept so the file can be double-clicked open in the file explorer,
 *   consistent with the data directory's standing tradeoff.
 * - **The manifest lives on disk and in memory**. Its persistence path follows the same one as
 *   chat.json / relay.json (see buildDocs in files.ts): writes are diff-based and can sync as a
 *   fallback before tab close; reads go through parseDocs.
 * - **Paths in this module are always relative to the current user** (`docs/{goal}/static/…`);
 *   on disk the `*User*` group in lib/storage adds the `users/{uid}/` prefix. Calling a bare
 *   storage function directly would write to `docs/` under the data root, splitting it from the
 *   manifest that goes through buildDocs — that was the very bug that was fixed. The in-memory
 *   copy lets the renderer get the type and display name **synchronously**; an async manifest
 *   lookup would make document rendering flash.
 * - **The manifest does not enter the context, and should not be read whole by the model**.
 *   Assets are fetched by documents and the model on demand.
 * - A referenced resource must not be silently deleted: reference scanning can say 'who
 *   references it' (see scanRefs); if references remain on deletion, an explicit force is
 *   required (the library UI's delete button enforces this).
 */

/**
 * This file is a barrel: implementations live under learn/static/ by responsibility; this file
 * only re-exports the original exports verbatim, so callers' imports need no changes.
 *
 * - static/types.ts     data shape: one resource, whether it is text or binary, who references
 *   it
 * - static/ext.ts       extension / type / mime derivation and display name
 * - static/manifest.ts  manifest (serialization): manifestText writes, parseManifest reads back
 * - static/location.ts  location: goal dir, asset dir, and the file's relative path under the
 *   data root
 * - static/ops.ts       pure-function manifest read/write (add/remove/edit/query, always returns
 *   a new store)
 * - static/hash.ts      content fingerprint: SHA-256, falling back to FNV-1a when unavailable
 * - static/refs.ts      reference scan: the moji:static/ syntax and 'who references it'
 * - static/read.ts      file reading: text content, image bytes (shared cache with chat
 *   bubbles), untracked files
 * - static/write.ts     persistence and cleanup: attachment transfer, body writing, file
 *   deletion, reveal in file explorer
 */

export type { ResourceRef, ResourceType, StaticResource } from './static/types'

export {
  baseNameOf,
  extOf,
  fileNameOf,
  isImageExt,
  mimeOfExt,
  shortUuid,
  typeOfExt,
} from './static/ext'

export { MANIFEST_VERSION, manifestText, normalizeResourceList, parseManifest } from './static/manifest'

export { goalDirOf, goalStaticDir, manifestPathOf, resourceRel, retargetStaticRefs } from './static/location'

export {
  addResource,
  dropResource,
  findResource,
  makeResource,
  patchResource,
  resourcesOf,
  withResources,
} from './static/ops'

export { findByHash, hashBytes, hashOfText, shortHash } from './static/hash'

export {
  STATIC_SCHEME,
  refCountOf,
  scanRefs,
  staticToken,
  uuidsIn,
  uuidFromHref,
} from './static/refs'

export {
  cachedResourceUrl,
  listUntracked,
  loadImageByRel,
  loadResourceImage,
  readResourceText,
  subscribeResources,
} from './static/read'

export type { SaveResourceResult } from './static/write'
export {
  MAX_RESOURCE_BYTES,
  formatBytes,
  messageFileOf,
  removeResourceFile,
  revealResource,
  saveStaticImage,
  saveStaticText,
  writeResourceText,
} from './static/write'
