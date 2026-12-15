import type { LearnStore, ProjectNodeEntity, TabRef } from '../../../learn/types'
import { notesOf, nodeById } from '../../../learn/v4/view'
import { focusedTab } from '../../../learn/groups'
import { tabNodeId, fileNameOf as localFileNameOf } from '../../../learn/tabs'
import { wsRevealOfAbs, wsRefOfRel, wsRelOf } from '../../../learn/workspace'
import { resolveProjectRoot } from '../../../learn/v4/projectView'
import { getAllNodes, getNodesByKind } from '../../../learn/v4/selectors'
import { readLocalFile } from '../../../lib/localFiles'
import { readUserText, userAbsPrefix } from '../../../lib/storage'
import { isElectron, native } from '../../../lib/native'

/** The successfully parsed quote block: body + the tab computed on the fly */
export interface ResolvedQuoteTarget {
  content: string
  tabRef: TabRef
}

/**
 * Unified parsing of source quote code blocks (```quote): absolute path / note widget / node
 * workspace / project directory / user data directory / ordinary local file — try the six
 * paths in order and return on the first read (including the computed tab).
 */
export async function resolveQuoteTarget(
  s: LearnStore,
  rawPath: string,
): Promise<ResolvedQuoteTarget | null> {
  let cleanPath = (rawPath ?? '').trim().replace(/\\/g, '/')
  if (!cleanPath) return null

  let decodedPath = cleanPath
  try {
    if (cleanPath.includes('%')) {
      decodedPath = decodeURIComponent(cleanPath).replace(/\\/g, '/')
    }
  } catch {}

  const projects: ProjectNodeEntity[] = getNodesByKind(s, 'directory').map(
    (rec) => ({ ...rec.data, id: rec.id, title: rec.title, goalId: rec.goalId }) as ProjectNodeEntity,
  )
  const uPrefix = userAbsPrefix()?.replace(/\\/g, '/')
  const isAbs = (p: string) => /^[a-zA-Z]:[\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\')

  // 1. Try reading a single absolute path directly
  const tryReadAbs = async (absP: string): Promise<ResolvedQuoteTarget | null> => {
    if (!absP) return null
    let content: string | null = null

    // 1.1 If under the user data root, prefer readUserText
    if (uPrefix && absP.startsWith(uPrefix)) {
      const rel = absP.slice(uPrefix.length).replace(/^[\/]+/, '')
      try {
        const res = await readUserText(rel)
        if (res !== null) content = res
      } catch {}
    }

    // 1.2 readLocalFile for external files
    if (content === null) {
      try {
        const res = await readLocalFile(absP)
        if (res.ok && typeof res.content === 'string') content = res.content
      } catch {}
    }

    // 1.3 projectFs read
    if (content === null && isElectron()) {
      try {
        const allRoots = projects
          .map((pr) => resolveProjectRoot(s, pr))
          .filter((r): r is string => Boolean(r))
        if (allRoots.length > 0) {
          const r = await native().projectFs({ op: 'read', path: absP, roots: allRoots, encoding: 'utf8' })
          if (r.ok && r.op === 'read' && typeof r.content === 'string') content = r.content
        }
      } catch {}
    }

    if (content === null) return null

    // Build a valid TabRef
    const reveal = wsRevealOfAbs(s, absP, uPrefix ?? null)
    if (reveal) {
      return { content, tabRef: { kind: 'ws', nodeId: reveal.nodeId, seg: reveal.rel } }
    }
    if (uPrefix && absP.startsWith(uPrefix)) {
      const rel = absP.slice(uPrefix.length).replace(/^[\/]+/, '')
      const wsRef = wsRefOfRel(s, rel)
      if (wsRef) {
        return { content, tabRef: wsRef }
      }
    }
    return {
      content,
      tabRef: { kind: 'local', path: absP, title: localFileNameOf(absP) },
    }
  }

  // If what was passed is an absolute path
  if (isAbs(cleanPath)) {
    const res = await tryReadAbs(cleanPath)
    if (res) return res
  }
  if (isAbs(decodedPath) && decodedPath !== cleanPath) {
    const res = await tryReadAbs(decodedPath)
    if (res) return res
  }

  // Collect related nodes
  const fRef = focusedTab(s.docArea)?.ref
  const currentViewingId = (fRef ? tabNodeId(fRef) : null) ?? s.activeNodeId
  const activeGoal = s.goals.find((g) => g.id === s.activeGoalId)
  const relevantNodeIds = new Set<string>()
  if (currentViewingId) relevantNodeIds.add(currentViewingId)
  if (s.activeNodeId) relevantNodeIds.add(s.activeNodeId)
  if (activeGoal?.rootNodeId) relevantNodeIds.add(activeGoal.rootNodeId)
  for (const n of getAllNodes(s)) {
    if (n.goalId === s.activeGoalId) relevantNodeIds.add(n.id)
  }

  const pathVariants = [cleanPath]
  if (decodedPath !== cleanPath) pathVariants.push(decodedPath)

  for (const variant of pathVariants) {
    // 2. Check whether it is a note widget
    const noteTarget = variant.replace(/^(?:note|notes|笔记)[\/:]/i, '').replace(/\.md$/i, '').trim()
    for (const nid of relevantNodeIds) {
      const n = nodeById(s, nid)
      if (!n) continue
      const notes = notesOf(n)
      const foundNote = notes.find((nt) => nt.name === noteTarget || nt.name === variant)
      if (foundNote && typeof foundNote.content === 'string') {
        return {
          content: foundNote.content,
          tabRef: { kind: 'note', nodeId: foundNote.id },
        }
      }
    }

    const relPath = variant.replace(/^\.\//, '')
    const relWithoutWs = relPath.startsWith('workspace/') ? relPath.slice('workspace/'.length) : relPath

    // 3. Check the node workspace directory (workspace/)
    for (const nid of relevantNodeIds) {
      const wsRel = wsRelOf(s, nid)
      if (!wsRel) continue

      const candidateRels = [
        `${wsRel}/${relWithoutWs}`,
        `${wsRel.replace(/\/workspace$/, '')}/${relPath}`,
      ]
      for (const cr of candidateRels) {
        try {
          const txt = await readUserText(cr)
          if (txt !== null) {
            const wsRef = wsRefOfRel(s, cr) ?? { kind: 'ws', nodeId: nid, seg: relWithoutWs }
            return { content: txt, tabRef: wsRef }
          }
        } catch {}
        if (uPrefix) {
          const absP = `${uPrefix}/${cr}`
          const absRes = await tryReadAbs(absP)
          if (absRes) return absRes
        }
      }
    }

    // 4. Check declared project nodes (Project Nodes)
    const candidateProjects: ProjectNodeEntity[] = []
    if (s.activeNodeId) {
      const downEdges = s.edges.filter((e) => e.from === s.activeNodeId)
      for (const e of downEdges) {
        const p = projects.find((pr) => pr.id === e.to)
        if (p) candidateProjects.push(p)
      }
    }
    if (s.activeGoalId) {
      for (const pr of projects) {
        if (pr.goalId === s.activeGoalId && !candidateProjects.some((cp) => cp.id === pr.id)) {
          candidateProjects.push(pr)
        }
      }
    }
    for (const pr of projects) {
      if (!candidateProjects.some((cp) => cp.id === pr.id)) {
        candidateProjects.push(pr)
      }
    }

    for (const proj of candidateProjects) {
      const root = resolveProjectRoot(s, proj)
      if (!root) continue
      const full = root.replace(/[\\/]+$/, '') + '/' + relPath.replace(/^[\\/]+/, '')
      const absRes = await tryReadAbs(full)
      if (absRes) return absRes
    }

    // 5. Read the user data directory directly by relative path
    const directUserRels = [relPath, `docs/${relPath}`]
    for (const dur of directUserRels) {
      try {
        const txt = await readUserText(dur)
        if (txt !== null) {
          const wsRef = wsRefOfRel(s, dur)
          if (wsRef) return { content: txt, tabRef: wsRef }
          const absP = uPrefix ? `${uPrefix}/${dur}` : dur
          return { content: txt, tabRef: { kind: 'local', path: absP, title: localFileNameOf(absP) } }
        }
      } catch {}
    }

    // 6. Finally try an ordinary local file path read
    try {
      const r = await readLocalFile(relPath)
      if (r.ok && typeof r.content === 'string') {
        return {
          content: r.content,
          tabRef: { kind: 'local', path: relPath, title: localFileNameOf(relPath) },
        }
      }
    } catch {}
  }

  return null
}

/** Find the [start, end) of this plot fence in the document source: start points to the ```plot line start, end past the closing ``` */
export function findPlotFenceRange(content: string, raw: string): { start: number; end: number } | null {
  const body = raw.trim()
  if (!body) return null
  const marker = '```plot'
  let from = 0
  for (;;) {
    const start = content.indexOf(marker, from)
    if (start < 0) return null
    const lineEnd = content.indexOf('\n', start + marker.length)
    if (lineEnd < 0) return null
    const close = content.indexOf('```', lineEnd)
    if (close < 0) return null
    if (content.slice(lineEnd + 1, close).trim() === body) return { start, end: close + 3 }
    from = close + 3
  }
}
