/**
 * Wrap the three capability groups — page / surface / speech — into the object plugins receive
 * (`unyra.page` / `unyra.ui.surface` / `unyra.speech`).
 *
 * Permissions are checked here: page / speech not declared in manifest.permissions throws
 * immediately, at the moment the plugin calls (not at load time), so loading does not fail the whole
 * plugin for a missing declaration.
 */
import type {
  PluginMarkDef,
  PluginPage,
  PluginSpeech,
  PluginSurface,
} from './pluginApi'
import {
  addMark,
  clearMarks,
  listMarks,
  onMarkAction,
  removeMark,
  selectionOf,
  activePage,
  updateMark,
} from './pluginPage'
import {
  registerPanel,
  registerSelectionAction,
  registerToolButton,
} from './pluginSurface'
import { createPluginSpeech } from './pluginSpeech'

export interface PluginWebApiOptions {
  pluginId: string
  /** Provided by plugins.ts: whether page/speech permission is granted */
  requirePermission: (permission: 'page' | 'speech') => void
}

/** Layer name marked by the plugin: built-ins are 'builtin'; the rest carry a plugin: prefix, and the main process only allows this prefix */
export function markOwnerOf(pluginId: string): string {
  return `plugin:${pluginId}`
}

export function createPluginPageApi(opts: PluginWebApiOptions): PluginPage {
  const owner = markOwnerOf(opts.pluginId)
  const need = (): void => opts.requirePermission('page')
  return {
    active: () => {
      need()
      return activePage()
    },
    selection: () => {
      need()
      return selectionOf()
    },
    marks: {
      add: (def: PluginMarkDef) => {
        need()
        return addMark(owner, {
          term: def.term,
          occurrence: def.occurrence,
          body: def.body ?? def.card?.body ?? '',
          card: def.card,
        })
      },
      update: (id, patch) => {
        need()
        updateMark(owner, id, {
          ...(patch.term !== undefined ? { term: patch.term } : {}),
          ...(patch.occurrence !== undefined ? { occurrence: patch.occurrence } : {}),
          ...(patch.body !== undefined ? { body: patch.body } : {}),
          ...(patch.card !== undefined ? { card: patch.card } : {}),
        })
      },
      remove: (id) => {
        need()
        removeMark(owner, id)
      },
      list: () => {
        need()
        return listMarks(owner).map((s) => ({
          id: s.id ?? '',
          term: s.term,
          occurrence: s.occurrence,
          body: s.body,
          card: s.card,
        }))
      },
      clear: () => {
        need()
        clearMarks(owner)
      },
      onAction: (cb) => {
        need()
        return onMarkAction(owner, cb)
      },
    },
  }
}

export function createPluginSurfaceApi(opts: PluginWebApiOptions): PluginSurface {
  const pluginId = opts.pluginId
  const need = (): void => opts.requirePermission('page')
  return {
    toolButton: (def) => {
      need()
      return registerToolButton(pluginId, 'web', def)
    },
    panel: (def) => {
      need()
      return registerPanel(pluginId, 'web', def)
    },
    selectionAction: (def) => {
      need()
      return registerSelectionAction(pluginId, def)
    },
  }
}

export function createPluginSpeechApi(opts: PluginWebApiOptions): PluginSpeech {
  const speech = createPluginSpeech()
  const need = (): void => opts.requirePermission('speech')
  return {
    voices: () => {
      need()
      return speech.voices()
    },
    speak: (text, o) => {
      need()
      return speech.speak(text, o)
    },
    stop: () => {
      need()
      speech.stop()
    },
    pause: () => {
      need()
      speech.pause()
    },
    resume: () => {
      need()
      speech.resume()
    },
    isSpeaking: () => {
      need()
      return speech.isSpeaking()
    },
  }
}

/** Build the three things a plugin receives at once: page / ui.surface / speech (each permission checked lazily) */
export function createPluginWebApi(opts: PluginWebApiOptions): {
  page: PluginPage
  surface: PluginSurface
  speech: PluginSpeech
} {
  return {
    page: createPluginPageApi(opts),
    surface: createPluginSurfaceApi(opts),
    speech: createPluginSpeechApi(opts),
  }
}
