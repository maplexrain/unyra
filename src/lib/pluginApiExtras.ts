/**
 * Third batch of unyra API capabilities (file / document / clipboard / events / doc components /
 * classroom extensions).
 *
 * Separate from plugins.ts: that file handles compilation, loading, and pages/commands, and is
 * already near the size limit. Here only entry + permission check + a small host bridge construct
 * a slice of `UnyraApi`.
 */
import { native } from './native'
import { t } from '../i18n'
import { pluginConfirm } from './pluginHost'
import { pluginDocActive, pluginDocInsert } from './pluginDocs'
import { onPluginEventFor, clearPluginEventListeners, PLUGIN_EVENT_NAMES } from './pluginEvents'
import {
  registerPluginDocumentComponent,
  clearPluginDocumentComponents,
} from '../lib/componentBlock/pluginComponents'
import { getDocumentComponent } from '../lib/componentBlock/registry'
import {
  registerPluginClassroomView,
  registerPluginClassroomAction,
  clearPluginClassroom,
  getPluginClassroomAction,
  pluginActionVerbsOf,
} from '../learn/classroom/pluginRegistry'
import { getClassroomComponent } from '../learn/classroom/registry'
import { addPluginActionVerb, removePluginActionVerb, VISUAL_VERB_WHITELIST } from '../learn/classroom/verbs'
import type {
  PluginClassroom,
  PluginClipboard,
  PluginDesign,
  PluginDocs,
  PluginEvents,
  PluginFileHandle,
  PluginFiles,
  PluginRegistrationHost,
} from './pluginApi'
import type { PluginEntry } from '../../shared/ipc'

type Extras = UnyraApiExtras

/** These are a subset of `UnyraApi`; field types align automatically when merged back into the main object. */
export interface UnyraApiExtras {
  files: PluginFiles
  clipboard: PluginClipboard
  docs: PluginDocs
  events: PluginEvents
  design: PluginDesign
  classroom: PluginClassroom
}

export interface PluginExtrasDeps {
  entry: PluginEntry
  host?: PluginRegistrationHost
  requirePermission(permission: 'files' | 'clipboard' | 'docs' | 'page'): void
}

function wrapHandle(pluginId: string, info: { token: string; name: string; mode: 'open' | 'save' }): PluginFileHandle {
  return {
    token: info.token,
    name: info.name,
    mode: info.mode,
    async readText() {
      const res = await native().plugins.filesHandleRead(pluginId, info.token)
      if (!res.ok) throw new Error(res.error)
      return res.text
    },
    async writeText(text) {
      const res = await native().plugins.filesHandleWrite(pluginId, info.token, String(text))
      if (!res.ok) throw new Error(res.error)
    },
    async stat() {
      const res = await native().plugins.filesHandleStat(pluginId, info.token)
      if (!res.ok) throw new Error(res.error)
      return { name: res.name, mode: res.mode, size: res.size, mtime: res.mtime }
    },
    async release() {
      await native().plugins.filesHandleRelease(pluginId, info.token)
    },
  }
}

function createFiles(deps: PluginExtrasDeps): PluginFiles {
  const pluginId = deps.entry.id
  const pick = async (opts: Parameters<PluginFiles['pick']>[0] = {}) => {
    deps.requirePermission('files')
    const res = await native().plugins.filesPick(pluginId, opts)
    if (!res.ok) throw new Error(res.error)
    return res.handles.map((handle) => wrapHandle(pluginId, handle))
  }
  return {
    async home() {
      deps.requirePermission('files')
      const res = await native().plugins.filesHome(pluginId)
      if (!res.ok) throw new Error(res.error)
      return { root: res.root, maxBytes: res.maxBytes, fileMaxBytes: res.fileMaxBytes }
    },
    async list(relPath = '') {
      deps.requirePermission('files')
      const res = await native().plugins.filesList(pluginId, relPath)
      if (!res.ok) throw new Error(res.error)
      return res.entries
    },
    async readText(relPath) {
      deps.requirePermission('files')
      const res = await native().plugins.filesRead(pluginId, relPath)
      if (!res.ok) throw new Error(res.error)
      return res.text
    },
    async writeText(relPath, text) {
      deps.requirePermission('files')
      const res = await native().plugins.filesWrite(pluginId, relPath, String(text))
      if (!res.ok) throw new Error(res.error)
    },
    async mkdir(relPath) {
      deps.requirePermission('files')
      const res = await native().plugins.filesMkdir(pluginId, relPath)
      if (!res.ok) throw new Error(res.error)
    },
    async remove(relPath, opts) {
      deps.requirePermission('files')
      const res = await native().plugins.filesRemove(pluginId, relPath, opts?.recursive === true)
      if (!res.ok) throw new Error(res.error)
    },
    pick,
    async save(opts = {}) {
      const picked = await pick({ ...opts, mode: 'save', multiple: false })
      return picked[0] ?? null
    },
  }
}

function createDocs(deps: PluginExtrasDeps): PluginDocs {
  return {
    active() {
      deps.requirePermission('docs')
      return pluginDocActive()
    },
    async insert(text, opts) {
      deps.requirePermission('docs')
      const snapshot = pluginDocActive()
      if (!snapshot) throw new Error(t('No document is open'))
      if (!snapshot.canInsert) throw new Error(t('The current document does not support insertion'))
      const value = String(text)
      if (!value.trim()) return false
      if (value.length > 200_000) throw new Error(t('The inserted content is too long (limit 200,000 characters)'))
      const preview = value.length > 400 ? value.slice(0, 400) + '…' : value
      const ok = await pluginConfirm({
        title: t('Plugin "{0}" wants to modify the current document', deps.entry.name),
        message: t('Document: {0}\n\n{1}', snapshot.title, preview),
        confirmLabel: t('Insert'),
      })
      if (!ok) return false
      return pluginDocInsert(value, opts?.position === 'start' ? 'start' : 'end')
    },
  }
}

function createEvents(deps: PluginExtrasDeps): PluginEvents {
  return {
    on(name, listener) {
      if (typeof listener !== 'function') throw new Error(t('events.on expects a function'))
      // Page-type events carry selection text and address; allowed by the page permission (same gate as unyra.page)
      if (name.startsWith('page:')) deps.requirePermission('page')
      const off = onPluginEventFor(deps.entry.id, name, listener)
      const dispose = () => off()
      deps.host?.onDispose(deps.entry.id, dispose)
      return () => {
        off()
        deps.host?.removeDisposer?.(deps.entry.id, dispose)
      }
    },
    names: PLUGIN_EVENT_NAMES,
  }
}

function createDesign(deps: PluginExtrasDeps): PluginDesign {
  return {
    registerDocComponent(def) {
      if (!def || typeof def !== 'object') throw new Error(t('design.registerDocComponent expects an object'))
      const tag = typeof def.tag === 'string' ? def.tag.trim() : ''
      if (!tag) throw new Error(t('A document component needs a tag'))
      if (getDocumentComponent(tag)) throw new Error(t('Document component tag already exists: {0}', tag))
      const remove = registerPluginDocumentComponent(deps.entry.id, def)
      deps.host?.onDispose(deps.entry.id, remove)
      return remove
    },
  }
}

function createClassroom(deps: PluginExtrasDeps): PluginClassroom {
  return {
    registerView(def) {
      if (!def || typeof def !== 'object') throw new Error(t('classroom.registerView expects an object'))
      if (getClassroomComponent(String(def.tag ?? ''))) throw new Error(t('Classroom component tag already exists: {0}', String(def.tag ?? '')))
      const remove = registerPluginClassroomView(deps.entry.id, def)
      deps.host?.onDispose(deps.entry.id, remove)
      return remove
    },
    registerAction(def) {
      if (!def || typeof def !== 'object') throw new Error(t('classroom.registerAction expects an object'))
      const verb = String(def.verb ?? '').trim()
      if (!verb) throw new Error(t('A classroom action needs a verb'))
      // Verbs are looked up lowercase at compile time, but the whitelist keeps its case; comparison must be lowercase,
      // otherwise a plugin registering `fadein` silently overrides the built-in `fadeIn`.
      const lower = verb.toLowerCase()
      const taken = [...VISUAL_VERB_WHITELIST].some((item) => item.toLowerCase() === lower)
      if (taken || getPluginClassroomAction(verb)) {
        throw new Error(t('Classroom action verb already exists: {0}', verb))
      }
      const remove = registerPluginClassroomAction(deps.entry.id, def)
      addPluginActionVerb(verb)
      const dispose = () => {
        remove()
        removePluginActionVerb(verb)
      }
      deps.host?.onDispose(deps.entry.id, dispose)
      return () => {
        dispose()
        deps.host?.removeDisposer?.(deps.entry.id, dispose)
      }
    },
  }
}

export function createPluginExtrasApi(deps: PluginExtrasDeps): Extras {
  return {
    files: createFiles(deps),
    clipboard: {
      async writeText(text) {
        deps.requirePermission('clipboard')
        const res = await native().plugins.clipboardWrite(String(text))
        if (!res.ok) throw new Error(res.error)
      },
    },
    docs: createDocs(deps),
    events: createEvents(deps),
    design: createDesign(deps),
    classroom: createClassroom(deps),
  }
}

/** On plugin unload, clear its registered doc components / classroom extensions (without relying on the plugin calling onDispose itself). */
export function clearPluginContentRegistrations(pluginId: string): void {
  clearPluginEventListeners(pluginId)
  clearPluginDocumentComponents(pluginId)
  for (const verb of pluginActionVerbsOf(pluginId)) removePluginActionVerb(verb)
  clearPluginClassroom(pluginId)
}
