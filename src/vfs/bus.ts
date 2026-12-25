/**
 * Reactive VFS bus.
 *
 * Core mechanism:
 * 1. 0ms optimistic in-memory cache (read/write-through);
 * 2. Anti-echo interception net based on hash and timestamp;
 * 3. Fine-grained reactive subscription broadcast at entity and path level.
 */
import type { FileChangeEvent, FileChangeCallback } from './types'
import { matchEntity, normalizeRelativePath } from './registry'

/** Lightweight fast string hash (for anti-echo comparison) */
export function quickHash(str: string): string {
  let hash = 5381
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) ^ str.charCodeAt(i)
  }
  return (hash >>> 0).toString(16)
}

interface RecentWrite {
  path: string
  hash: string
  timestamp: number
  txId: string
}

export class ReactiveVfsBus {
  /** In-memory data cache: normalizedPath -> parsedData (LRU capped) */
  private cache = new Map<string, unknown>()

  /** Raw text cache: normalizedPath -> rawContent (LRU capped) */
  private rawCache = new Map<string, string>()

  /** Max in-memory cache entry count, to avoid old-generation memory growth after long runs */
  private static readonly MAX_CACHE_ENTRIES = 300

  private setRawCacheEntry(norm: string, rawStr: string): void {
    if (this.rawCache.has(norm)) {
      this.rawCache.delete(norm)
    }
    this.rawCache.set(norm, rawStr)
    while (this.rawCache.size > ReactiveVfsBus.MAX_CACHE_ENTRIES) {
      const oldest = this.rawCache.keys().next().value
      if (oldest === undefined) break
      this.rawCache.delete(oldest)
    }
  }

  private setCacheEntry(norm: string, data: unknown): void {
    if (this.cache.has(norm)) {
      this.cache.delete(norm)
    }
    this.cache.set(norm, data)
    while (this.cache.size > ReactiveVfsBus.MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
  }

  /** Get current VFS cache metrics */
  public getCacheStats(): { dataCount: number; rawCount: number; maxEntries: number } {
    return {
      dataCount: this.cache.size,
      rawCount: this.rawCache.size,
      maxEntries: ReactiveVfsBus.MAX_CACHE_ENTRIES,
    }
  }

  /** Manually clear all in-memory caches */
  public clearAllCache(): void {
    this.cache.clear()
    this.rawCache.clear()
  }

  /** Entity-level subscribers: entityId -> Set<Callback> */
  private entityListeners = new Map<string, Set<FileChangeCallback>>()

  /** Path-level exact subscribers: normalizedPath -> Set<Callback> */
  private pathListeners = new Map<string, Set<FileChangeCallback>>()

  /** Global wildcard subscribers */
  private globalListeners = new Set<FileChangeCallback>()

  /** Recent self-write queue (for anti-echo interception) */
  private recentWrites: RecentWrite[] = []

  /** Anti-echo time window (ms) */
  private echoWindowMs = 3500

  constructor() {
    this.setupAutoPrune()
  }

  /**
   * Clean up expired anti-echo records
   */
  private setupAutoPrune() {
    if (typeof setInterval !== 'undefined') {
      const timer = setInterval(() => {
        const now = Date.now()
        this.recentWrites = this.recentWrites.filter(
          (w) => now - w.timestamp < this.echoWindowMs,
        )
      }, 5000)
      if (typeof timer === 'object' && timer !== null && 'unref' in timer && typeof (timer as any).unref === 'function') {
        (timer as any).unref()
      }
    }
  }

  /**
   * Record a self-write (stamped with the anti-echo marker)
   */
  private recordSelfWrite(normPath: string, hash: string, txId: string) {
    this.recentWrites.push({
      path: normPath,
      hash,
      timestamp: Date.now(),
      txId,
    })
    // Keep the queue compact
    if (this.recentWrites.length > 200) {
      this.recentWrites.shift()
    }
  }

  /**
   * Whether a change event is an echo of a self-write
   */
  public isEcho(rawPath: string, content?: string): boolean {
    const norm = normalizeRelativePath(rawPath)
    if (!content) {
      // With no content, allow/intercept by the recent same path
      const now = Date.now()
      return this.recentWrites.some(
        (w) => w.path === norm && now - w.timestamp < 1200,
      )
    }
    const hash = quickHash(content)
    const now = Date.now()
    return this.recentWrites.some(
      (w) => w.path === norm && w.hash === hash && now - w.timestamp < this.echoWindowMs,
    )
  }

  /**
   * Subscribe to all file changes of the given entity
   */
  public subscribeEntity<T = unknown>(
    entityId: string,
    callback: FileChangeCallback<T>,
  ): () => void {
    let set = this.entityListeners.get(entityId)
    if (!set) {
      set = new Set()
      this.entityListeners.set(entityId, set)
    }
    set.add(callback as FileChangeCallback)
    return () => {
      set?.delete(callback as FileChangeCallback)
    }
  }

  /**
   * Subscribe to exact changes of the given relative path
   */
  public subscribePath<T = unknown>(
    rawPath: string,
    callback: FileChangeCallback<T>,
  ): () => void {
    const norm = normalizeRelativePath(rawPath)
    let set = this.pathListeners.get(norm)
    if (!set) {
      set = new Set()
      this.pathListeners.set(norm, set)
    }
    set.add(callback as FileChangeCallback)
    return () => {
      set?.delete(callback as FileChangeCallback)
    }
  }

  /**
   * Subscribe to global file changes
   */
  public subscribeAll(callback: FileChangeCallback): () => void {
    this.globalListeners.add(callback)
    return () => {
      this.globalListeners.delete(callback)
    }
  }

  /**
   * Get the entity data cached in memory
   */
  public getCached<T = unknown>(rawPath: string): T | undefined {
    const norm = normalizeRelativePath(rawPath)
    return this.cache.get(norm) as T | undefined
  }

  /**
   * Get the raw text cached in memory
   */
  public getRawCached(rawPath: string): string | undefined {
    const norm = normalizeRelativePath(rawPath)
    return this.rawCache.get(norm)
  }

  /**
   * Parse text into structured data
   */
  private parseContent<T>(content: string, format?: string, fallback?: () => T): T {
    if (format === 'json') {
      try {
        return JSON.parse(content) as T
      } catch {
        return fallback ? fallback() : (null as unknown as T)
      }
    }
    return content as unknown as T
  }

  /**
   * Write a file (stamp the self-write token, update the optimistic cache, and dispatch the
   * change event)
   */
  public async write<T = unknown>(
    rawPath: string,
    contentOrData: T | string,
    opts?: {
      source?: 'ui' | 'agent' | 'vfs'
      txId?: string
      encoding?: 'utf8' | 'base64'
    },
  ): Promise<{ ok: boolean; path: string; error?: string }> {
    const norm = normalizeRelativePath(rawPath)
    const matched = matchEntity<T>(norm)
    const txId = opts?.txId || `tx_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const source = opts?.source || 'vfs'

    let rawStr = ''
    let parsedData: T

    if (typeof contentOrData === 'string') {
      rawStr = contentOrData
      parsedData = this.parseContent<T>(
        rawStr,
        matched?.entity.format,
        matched?.entity.defaultValue,
      )
    } else {
      parsedData = contentOrData
      rawStr =
        matched?.entity.format === 'json'
          ? JSON.stringify(contentOrData, null, 2)
          : String(contentOrData ?? '')
    }

    const hash = quickHash(rawStr)
    this.recordSelfWrite(norm, hash, txId)

    // Optimistically update the cache at 0ms
    this.setCacheEntry(norm, parsedData)
    this.setRawCacheEntry(norm, rawStr)

    // Dispatch the event to local subscribers
    const event: FileChangeEvent<T> = {
      path: rawPath,
      relativePath: norm,
      action: 'write',
      content: rawStr,
      data: parsedData,
      entity: matched?.entity,
      params: matched?.params,
      source,
      txId,
    }
    this.emit(event)

    // Persist to disk for real
    try {
      if (typeof window !== 'undefined' && window.mojiNative?.files?.write) {
        const res = await window.mojiNative.files.write(rawPath, rawStr, {
          encoding: opts?.encoding,
        })
        if (!res.ok) return { ok: false, path: rawPath, error: res.error }
      }
      return { ok: true, path: rawPath }
    } catch (err) {
      return { ok: false, path: rawPath, error: String(err) }
    }
  }

  /**
   * Handle file change notifications coming from outside (Agent IPC / disk watcher)
   */
  public notifyExternalChange(payload: {
    path: string
    action?: 'write' | 'edit' | 'delete' | 'create'
    content?: string
    source?: 'agent' | 'watcher' | 'ui'
  }): void {
    const norm = normalizeRelativePath(payload.path)
    const content = payload.content

    // Anti-echo interception: if it is the same content we just wrote ourselves, skip the redundant second broadcast
    if (this.isEcho(norm, content)) {
      return
    }

    const matched = matchEntity(norm)
    const action = payload.action || 'write'
    let parsedData: unknown = undefined

    if (action === 'delete') {
      this.cache.delete(norm)
      this.rawCache.delete(norm)
    } else if (content !== undefined) {
      this.setRawCacheEntry(norm, content)
      parsedData = this.parseContent(
        content,
        matched?.entity.format,
        matched?.entity.defaultValue,
      )
      this.setCacheEntry(norm, parsedData)
    }

    const event: FileChangeEvent = {
      path: payload.path,
      relativePath: norm,
      action,
      content,
      data: parsedData,
      entity: matched?.entity,
      params: matched?.params,
      source: payload.source || 'watcher',
    }

    this.emit(event)
  }

  /**
   * Dispatch the change event
   */
  private emit(event: FileChangeEvent): void {
    // 1. Entity-level listeners
    if (event.entity) {
      const entitySet = this.entityListeners.get(event.entity.id)
      if (entitySet) {
        for (const cb of entitySet) {
          try {
            cb(event)
          } catch (e) {
            console.error('[VfsBus] Entity listener threw:', e)
          }
        }
      }
    }

    // 2. Path-level listeners
    const pathSet = this.pathListeners.get(event.relativePath)
    if (pathSet) {
      for (const cb of pathSet) {
        try {
          cb(event)
        } catch (e) {
          console.error('[VfsBus] Path listener threw:', e)
        }
      }
    }

    // 3. Global listeners
    for (const cb of this.globalListeners) {
      try {
        cb(event)
      } catch (e) {
        console.error('[VfsBus] Global listener threw:', e)
      }
    }
  }

  /**
   * Destroy or clear
   */
  public clear(): void {
    this.cache.clear()
    this.rawCache.clear()
    this.entityListeners.clear()
    this.pathListeners.clear()
    this.globalListeners.clear()
    this.recentWrites = []
  }
}

/** Default VFS bus exported as a singleton */
export const vfsBus = new ReactiveVfsBus()
