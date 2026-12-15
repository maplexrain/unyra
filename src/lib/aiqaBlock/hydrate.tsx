import { createRoot, type Root } from 'react-dom/client'
import { decodeAttr } from '../fenceContext'
import { aiqaBlockHost } from './host'
import AiqaCard from './AiqaCard'

/**
 * Mount every aiqa placeholder container in the root as an interactive card component;
 * returns a cleanup function.
 */
export function hydrateAiqa(root: HTMLElement): () => void {
  const elements = root.querySelectorAll<HTMLElement>('.moji-aiqa[data-aiqa-id]')
  const mountedRoots: Root[] = []

  for (const el of Array.from(elements)) {
    const id = decodeAttr(el.dataset.aiqaId)
    const question = decodeAttr(el.dataset.aiqaQuestion)
    const system = decodeAttr(el.dataset.aiqaSystem)
    if (!id) continue

    const nodeId =
      el.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId ??
      aiqaBlockHost()?.getActiveNodeId() ??
      undefined

    try {
      const reactRoot = createRoot(el)
      reactRoot.render(
        <AiqaCard
          id={id}
          question={question}
          system={system}
          nodeId={nodeId}
        />,
      )
      mountedRoots.push(reactRoot)
    } catch (err) {
      console.warn('[aiqaBlock] hydrate error', err)
    }
  }

  return () => {
    const rootsToDispose = [...mountedRoots]
    // Queue the unmount asynchronously; calling unmount synchronously while React is running a layout effect races and triggers warnings
    queueMicrotask(() => {
      for (const r of rootsToDispose) {
        try {
          r.unmount()
        } catch {
          // Ignore errors from unmounted components
        }
      }
    })
  }
}
