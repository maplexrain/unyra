/**
 * 把「页面 / 插槽 / 朗读」三组能力包成插件拿到的对象（`unyra.page` / `unyra.ui.surface` / `unyra.speech`）。
 *
 * 权限在这里判：没在 manifest.permissions 里声明 page / speech 就直接抛，
 * 抛在插件调用那一刻（而不是加载那一刻），加载不会因为少声明而整插件失败。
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
  /** 由 plugins.ts 提供：命中 page/speech 权限 */
  requirePermission: (permission: 'page' | 'speech') => void
}

/** 插件标注的层名：内置是 'builtin'，其余都带 plugin: 前缀，主进程只放行这个前缀 */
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

/** 一次建出插件拿到的三件：page / ui.surface / speech（权限各自延迟判） */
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
