/**
 * 这个插件用到的 unyra API 子集（宿主模板的完整版由应用生成）。
 * 只声明实际调用的成员，编辑器里够用；运行时以宿主为准。
 */
declare module 'unyra' {
  import type { ComponentType } from 'react'

  export type PluginPermission = 'network' | 'notifications' | 'openExternal' | 'files' | 'clipboard' | 'docs' | 'page' | 'speech'

  export interface PluginManifest {
    name?: string
    version?: string
    description?: string
    author?: string
    apiVersion?: string
    permissions?: PluginPermission[]
  }

  export interface PluginKvStore {
    get<T = unknown>(key: string): Promise<T | undefined>
    set(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
    keys(): Promise<string[]>
  }

  export interface PluginStorage {
    read<T = unknown>(): Promise<T[]>
    append(value: unknown): Promise<void>
    replace(values: unknown[]): Promise<void>
    write(values: unknown[]): Promise<void>
    readonly kv: PluginKvStore
  }

  export interface PluginHttpRequest {
    url: string
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'
    headers?: Record<string, string>
    body?: string
    timeoutMs?: number
  }

  export type PluginHttpResult =
    | { ok: true; status: number; finalUrl?: string; body: string }
    | { ok: false; error: string }

  export interface PluginLogger {
    (message: string, ...args: unknown[]): void
    debug(message: string, ...args: unknown[]): void
    info(message: string, ...args: unknown[]): void
    warn(message: string, ...args: unknown[]): void
    error(message: string, ...args: unknown[]): void
  }

  export interface PluginPromptOptions {
    title: string
    message?: string
    defaultValue?: string
    placeholder?: string
    password?: boolean
    confirmLabel?: string
    cancelLabel?: string
  }

  export interface PluginPageInfo {
    tabId: string
    url: string
    title: string
  }

  export interface PluginPageSelection extends PluginPageInfo {
    text: string
    term: string
    occurrence: number
  }

  export interface PluginMarkAction {
    id: string
    label: string
  }

  export interface PluginMarkCard {
    title?: string
    body?: string
    actions?: PluginMarkAction[]
  }

  export interface PluginMarkDef {
    term: string
    occurrence?: number
    body?: string
    card?: PluginMarkCard
  }

  export interface PluginMark extends PluginMarkDef {
    readonly id: string
  }

  export interface PluginPageMarks {
    add(def: PluginMarkDef): string
    update(id: string, patch: Partial<PluginMarkDef>): void
    remove(id: string): void
    list(): PluginMark[]
    clear(): void
    onAction(cb: (markId: string, actionId: string) => void): () => void
  }

  export interface PluginPage {
    active(): PluginPageInfo | null
    selection(): PluginPageSelection | null
    readonly marks: PluginPageMarks
  }

  export interface PluginToolButtonDef {
    id: string
    title: string
    icon?: string
    active?: boolean
    onClick?: () => void
  }

  export interface PluginToolButtonHandle {
    setActive(active: boolean): void
    dispose(): void
  }

  export interface PluginPanelDef {
    id: string
    placement?: 'top-right' | 'right'
    trigger?: 'click' | 'hover'
    width?: number
    openInitially?: boolean
    component: ComponentType
  }

  export interface PluginPanelHandle {
    open(): void
    close(): void
    toggle(): void
    isOpen(): boolean
    dispose(): void
  }

  export interface PluginSelectionActionDef {
    id: string
    title: string
    icon?: string
    shortOnly?: boolean
    onPick(sel: { text: string; term: string; occurrence: number }): void
  }

  export interface PluginSurface {
    toolButton(def: PluginToolButtonDef): PluginToolButtonHandle
    panel(def: PluginPanelDef): PluginPanelHandle
    selectionAction(def: PluginSelectionActionDef): () => void
  }

  export interface PluginEvents {
    on(name: string, listener: (payload: unknown) => void): () => void
  }

  export interface PluginEvents {
    on(name: string, listener: (payload: unknown) => void): () => void
  }

  export interface PluginSpeechOptions {
    voiceId?: string
    rate?: number
    pitch?: number
    onStart?: () => void
    onEnd?: () => void
    onError?: (err: Error) => void
  }

  export interface PluginSpeechVoice {
    id: string
    name: string
    lang: string
  }

  export interface PluginSpeech {
    voices(): Promise<PluginSpeechVoice[]>
    speak(text: string, opts?: PluginSpeechOptions): Promise<void>
    stop(): void
    pause(): void
    resume(): void
    isSpeaking(): boolean
  }

  export const apiVersion: string
  export const manifest: Readonly<PluginManifest>
  export const storage: PluginStorage
  export const page: PluginPage
  export const speech: PluginSpeech
  export const events: PluginEvents
  export const ui: {
    toast(message: string, opts?: { action?: { label: string; onClick: () => void } }): void
    notify(payload: { title: string; body?: string; action?: { label: string; onClick: () => void } }): Promise<{ ok: boolean; error?: string }>
    confirm(opts: { title: string; message?: string } | string): Promise<boolean>
    prompt(opts: PluginPromptOptions | string): Promise<string | null>
    openExternal(url: string): Promise<void>
    readonly surface: PluginSurface
  }
  export const http: { request(req: PluginHttpRequest): Promise<PluginHttpResult> }
  export const log: PluginLogger
  export const commands: {
    register(command: { id: string; title: string; description?: string; run(): void | Promise<void> }): void
    execute(id: string): Promise<void>
    list(): Array<{ id: string; title: string; description?: string }>
  }
  export function onDispose(fn: () => void): () => void
}
