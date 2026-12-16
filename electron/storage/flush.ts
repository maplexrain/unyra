/**
 * Synchronous persistence before page unload: a batch of "write / delete / move" operations completes
 * synchronously before the renderer shuts down. Order, and why it must be synchronous and why move
 * items must precede delete items, are explained in flushSync below.
 */
import fs from 'node:fs'
import path from 'node:path'
import { stringify as stringifyYaml } from 'yaml'
import { moveTargets, resolveInside } from './files'
import { currentRoot } from './settings'

import type { FlushItem } from '../../shared/ipc'

// FlushItem used to have a copy here too (verbatim duplicate of electron/preload.ts and src/lib/native.ts):
// now unified through shared/ipc.ts and re-exported verbatim (electron/storage.ts still re-exports it).
export type { FlushItem }

/**
 * Synchronously write a batch. Called by the renderer via sendSync before page unload.
 *
 * Ordinary writes are async + debounced; once the page closes, any queued write not yet run is gone.
 * The last batch must therefore complete synchronously — block the renderer for a few milliseconds in
 * exchange for "the last edit before close is not lost".
 */
export function flushSync(items: unknown): { ok: boolean; failed: string[] } {
  const failed: string[] = []
  if (!Array.isArray(items)) return { ok: false, failed }
  for (const raw of items as FlushItem[]) {
    /**
     * Move items come first: one rename produces both a "move old directory" and a "delete old path"
     * entry; if the order is reversed, binaries in the resource library disappear with the old
     * directory (see movePath's note). Execution follows the array order only; this layer does not sort
     * for the caller — sorting needs global visibility, which this layer does not have.
     */
    if (raw.move) {
      const m = moveTargets(raw.rel, raw.to)
      if ('error' in m) {
        failed.push(String(raw?.rel))
        continue
      }
      // Same source and destination: nothing happens, not a failure
      if (m.noop) continue
      /*
       * Skip when the source does not exist, and **count it as no failure**: this is the last write
       * batch before close, and the caller submits move items unconditionally (it can no longer check
       * the disk first). A missing source directory is normal — this rename simply had no old directory
       * to move.
       */
      if (!fs.existsSync(m.from)) continue
      /*
       * Likewise **do not delete** an existing destination: same rule as movePath; prefer not moving
       * this time. Without this check, POSIX rename silently overwrites the same-named file.
       */
      if (fs.existsSync(m.to)) {
        failed.push(String(raw?.rel))
        continue
      }
      try {
        fs.mkdirSync(path.dirname(m.to), { recursive: true })
        fs.renameSync(m.from, m.to)
      } catch {
        // A same-volume rename failure here is not trivial: the following delete would remove resources that did not move,
        // so it must be recorded in failed to notify the caller, not skipped silently
        failed.push(String(raw?.rel))
      }
      continue
    }
    const full = resolveInside(currentRoot(), raw?.rel)
    if (!full) {
      failed.push(String(raw?.rel))
      continue
    }
    try {
      if (raw.remove) {
        if (full !== path.resolve(currentRoot())) fs.rmSync(full, { recursive: true, force: true })
        continue
      }
      fs.mkdirSync(path.dirname(full), { recursive: true })
      const text =
        raw.kind === 'yaml'
          ? stringifyYaml(raw.data ?? null, { lineWidth: 0 })
          : raw.kind === 'json'
            ? JSON.stringify(raw.data ?? null, null, 2)
            : typeof raw.data === 'string'
              ? raw.data
              : ''
      // This last trip before close is the final egress for data, so atomic writes matter even more (see atomicWrite in files.ts):
      // if killed mid-write, a half-written state.json would wipe favorites and conversations on next startup
      const tmp = full + '.tmp'
      fs.writeFileSync(tmp, text, 'utf-8')
      try {
        fs.renameSync(tmp, full)
      } catch {
        fs.rmSync(full, { force: true })
        fs.renameSync(tmp, full)
      }
    } catch {
      // The temp file may be half-written: clean it up before reporting failure; do not leave junk in the data directory
      fs.rmSync(full + '.tmp', { force: true })
      failed.push(String(raw?.rel))
    }
  }
  return { ok: failed.length === 0, failed }
}
