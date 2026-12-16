/**
 * React Hook for a reactive file entity (useFileEntity).
 *
 * Business components do not need to know the underlying IPC or file IO; they read and update
 * the file entity declaratively, just like ordinary React state.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { vfsBus } from './bus'
import { FILE_ENTITIES, resolveEntityPath } from './registry'
import type { FileEntityDef } from './types'

export function useFileEntity<T = unknown, S = T>(
  entityId: string,
  params: Record<string, string>,
  selector?: (data: T) => S,
): [S, (updater: T | ((prev: T) => T)) => Promise<void>] {
  const entityDef = useMemo(() => {
    return FILE_ENTITIES.find((e) => e.id === entityId) as FileEntityDef<T> | undefined
  }, [entityId])

  const resolvedPath = useMemo(() => {
    try {
      return resolveEntityPath(entityId, params)
    } catch {
      return ''
    }
  }, [entityId, params])

  const selectorRef = useRef(selector)
  selectorRef.current = selector

  // Read the initial value (prefer the in-memory cache; fall back to the entity default)
  const getInitialValue = (): T => {
    if (!resolvedPath) return entityDef ? entityDef.defaultValue() : (null as unknown as T)
    const cached = vfsBus.getCached<T>(resolvedPath)
    if (cached !== undefined) return cached
    return entityDef ? entityDef.defaultValue() : (null as unknown as T)
  }

  const [rawState, setRawState] = useState<T>(getInitialValue)

  // Subscribe to VFS changes
  useEffect(() => {
    if (!resolvedPath) return

    // On remount or path switch, sync the latest cache once first
    const current = vfsBus.getCached<T>(resolvedPath)
    if (current !== undefined) {
      setRawState(current)
    }

    const unsubscribe = vfsBus.subscribePath<T>(resolvedPath, (event) => {
      if (event.action === 'delete') {
        setRawState(entityDef ? entityDef.defaultValue() : (null as unknown as T))
      } else if (event.data !== undefined) {
        setRawState(event.data)
      }
    })

    return unsubscribe
  }, [resolvedPath, entityDef])

  // Compute the selector's exported value
  const selectedValue = useMemo(() => {
    if (typeof selectorRef.current === 'function') {
      try {
        return selectorRef.current(rawState)
      } catch {
        return rawState as unknown as S
      }
    }
    return rawState as unknown as S
  }, [rawState])

  // Update function
  const updateEntity = async (updater: T | ((prev: T) => T)) => {
    if (!resolvedPath) return
    const nextVal = typeof updater === 'function' ? (updater as (prev: T) => T)(rawState) : updater
    await vfsBus.write<T>(resolvedPath, nextVal, { source: 'ui' })
  }

  return [selectedValue, updateEntity]
}
