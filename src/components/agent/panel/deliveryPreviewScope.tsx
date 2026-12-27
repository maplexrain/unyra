/**
 * Per-message-list delivery preview scope.
 *
 * A chat panel provides one scope around its message list so only one bubble can have an
 * inline delivery preview expanded at a time. Panels are independent; blocks rendered
 * outside a provider (tests, isolated embeds) share a fallback scope.
 */
import { createContext, useContext, useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'

export const DELIVERY_PREVIEW_TRANSITION_MS = 320

export interface DeliveryPreviewScope {
  get(): string | null
  set(id: string | null): void
  subscribe(listener: () => void): () => void
}

export function createDeliveryPreviewScope(): DeliveryPreviewScope {
  let active: string | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => active,
    set: (id) => {
      if (active === id) return
      active = id
      listeners.forEach((listener) => listener())
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const fallbackScope = createDeliveryPreviewScope()
const DeliveryPreviewScopeContext = createContext<DeliveryPreviewScope>(fallbackScope)

export function DeliveryPreviewScopeProvider({
  children,
  active = true,
}: {
  children: ReactNode
  /** False while this panel is hidden (another tab / leaving the agent page): collapse its preview. */
  active?: boolean
}) {
  const scopeRef = useRef<DeliveryPreviewScope | null>(null)
  if (!scopeRef.current) scopeRef.current = createDeliveryPreviewScope()
  /*
   * A hidden panel remains mounted; without this it would keep an expanded tall preview and
   * silently restore it when the user returns. Leaving the page must close it.
   */
  useEffect(() => {
    if (!active) scopeRef.current?.set(null)
  }, [active])
  return <DeliveryPreviewScopeContext.Provider value={scopeRef.current}>{children}</DeliveryPreviewScopeContext.Provider>
}

export function useDeliveryPreviewScope(): DeliveryPreviewScope {
  return useContext(DeliveryPreviewScopeContext)
}

export function useActiveDeliveryPreviewId(scope: DeliveryPreviewScope): string | null {
  return useSyncExternalStore(scope.subscribe, scope.get, scope.get)
}