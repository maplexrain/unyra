/** This file owns: where assets live on disk — goal directory, asset directory, and the manifest and file body relative paths under the data root. */

import type { LearnStore } from '../types'
import { MANIFEST_FILE, STATIC_DIR } from '../v4/paths'
import { goalDir } from '../v4/paths'
import type { StaticResource } from './types'

/* ---------- Location ---------- */

/** Goal root directory: since V4 located by UUID (`goals/{goalId}`), the title does not participate in the path */
export function goalDirOf(store: LearnStore, goalId: string): string | null {
  return store.goals.some((g) => g.id === goalId) ? goalDir(goalId) : null
}

/** Asset directory: `docs/{goal}/static`; null when the goal does not exist */
export function goalStaticDir(store: LearnStore, goalId: string): string | null {
  const dir = goalDirOf(store, goalId)
  return dir ? dir + '/' + STATIC_DIR : null
}

export const manifestPathOf = (store: LearnStore, goalId: string): string | null => {
  const dir = goalStaticDir(store, goalId)
  return dir ? dir + '/' + MANIFEST_FILE : null
}

/** One asset's relative path under the data root */
export function resourceRel(store: LearnStore, goalId: string, res: StaticResource): string | null {
  const dir = goalStaticDir(store, goalId)
  return dir ? dir + '/' + res.uuid + (res.ext ? '.' + res.ext : '') : null
}

/**
 * After a goal directory is renamed (e.g. root node renamed), self-heal the static
 * relative path references (rel) of all attachments and images in that goal's
 * conversation, ensuring they point at the current latest goalStaticDir /
 * goalImagesDir.
 */
export function retargetStaticRefs(store: LearnStore, goalId?: string): LearnStore {
  const goalsToProcess = goalId ? store.goals.filter((g) => g.id === goalId) : store.goals
  if (!goalsToProcess.length) return store

  const goalDirs = new Map<string, string>()
  for (const g of goalsToProcess) {
    const dir = goalDirOf(store, g.id)
    if (dir) goalDirs.set(g.id, dir)
  }

  const retargetRel = (rel: string, goalDir: string): string => {
    if (!rel) return rel
    const staticMarker = '/static/'
    const sIdx = rel.lastIndexOf(staticMarker)
    if (sIdx !== -1) {
      const filePart = rel.slice(sIdx + staticMarker.length)
      return `${goalDir}/static/${filePart}`
    }
    const imagesMarker = '/images/'
    const iIdx = rel.lastIndexOf(imagesMarker)
    if (iIdx !== -1) {
      const filePart = rel.slice(iIdx + imagesMarker.length)
      return `${goalDir}/images/${filePart}`
    }
    return rel
  }

  let changed = false
  const nextConversations = store.conversations.map((conv) => {
    const goalDir = conv.goalId ? goalDirs.get(conv.goalId) : undefined
    if (!goalDir) return conv

    let convChanged = false
    const nextMessages = conv.messages.map((msg) => {
      let msgChanged = false
      let nextImages = msg.images
      if (nextImages && nextImages.length > 0) {
        nextImages = nextImages.map((img) => {
          const nextRel = retargetRel(img.rel, goalDir)
          if (nextRel !== img.rel) {
            msgChanged = true
            return { ...img, rel: nextRel }
          }
          return img
        })
      }

      let nextFiles = msg.files
      if (nextFiles && nextFiles.length > 0) {
        nextFiles = nextFiles.map((file) => {
          if (file.rel) {
            const nextRel = retargetRel(file.rel, goalDir)
            if (nextRel !== file.rel) {
              msgChanged = true
              return { ...file, rel: nextRel }
            }
          }
          return file
        })
      }

      let nextParts = msg.parts
      if (nextParts && nextParts.length > 0) {
        nextParts = nextParts.map((part) => {
          if (part.type === 'tool' && part.images && part.images.length > 0) {
            let partChanged = false
            const nextPartImages = part.images.map((img) => {
              const nextRel = retargetRel(img.rel, goalDir)
              if (nextRel !== img.rel) {
                partChanged = true
                return { ...img, rel: nextRel }
              }
              return img
            })
            if (partChanged) {
              msgChanged = true
              return { ...part, images: nextPartImages }
            }
          }
          return part
        })
      }

      if (msgChanged) {
        convChanged = true
        return {
          ...msg,
          ...(nextImages ? { images: nextImages } : {}),
          ...(nextFiles ? { files: nextFiles } : {}),
          parts: nextParts,
        }
      }
      return msg
    })

    if (convChanged) {
      changed = true
      return { ...conv, messages: nextMessages }
    }
    return conv
  })

  return changed ? { ...store, conversations: nextConversations } : store
}

