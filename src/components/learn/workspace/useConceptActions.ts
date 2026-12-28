/*
 * This file owns: every action on a body selection —
 * "learn" (select a term or moji:learn link → align to the outline goal item → port-extend
 * and create the document → tutor starts lecturing), "understand" (attach an AI annotation to
 * the term), writing / deleting one's own annotations, Vim `:ask` question about the selection,
 * and registration of the "click to learn" links written by the AI.
 *
 * All these share one principle: **the body render layer only reports what happened; the
 * decision lives here** — whether to create a node, which context to send, and whether to
 * block when no Key is configured are all jobs that talk to the Agent and the store.
 */

import { useCallback, useEffect, useRef } from 'react'
import type { AnnotationAnchor, AnnotationPatch, AnnotationStyle, DocKind, LearnStore } from '../../../learn/types'
import {
  annotationAnchorKey,
  annotationAnchorOf,
  annotationDomKey,
  createGloss,
  withGloss,
  withPrimaryGloss,
} from '../../../learn/annotationModel'
import { docOf } from '../../../learn/types'
import {
  addAnnotation,
  ensureConversation,
  nodeById,
  removeAnnotation,
  resolveDisplayedConversation,
  updateAnnotation,
  updateDoc,
} from '../../../learn/v4/view'
import { getNode, getNoteNodesOfDoc } from '../../../learn/v4/selectors'
import { replaceTermWithLink, setLearnLinkHandler } from '../../../lib/nodeLink'
import { offsetToLineCol } from '../../../learn/text'
import type { DocSource } from '../NodeNote'
import type { useAgent } from '../../../learn/useAgent'
import { alignLearnToHostDoc, resolveDeclaredHost, resolveLearnHost } from './learnConceptAlign'
import {
  generateUnderstandGloss,
  type UnderstandRequest,
  type UnderstandTabContext,
} from '../../../learn/ai/understand'
import { setWebAnnotProvider } from '../web/webAnnotProvider'
import { UNDERSTAND_SELECTION_MAX_CHARS } from '../../../../shared/readingLimits'
import { t } from '../../../i18n'

type AgentApi = ReturnType<typeof useAgent>

/** Toast carries only the short label; the full passage term is still stored verbatim in the annotation */
function termLabel(term: string): string {
  const flat = term.replace(/\s+/g, ' ').trim()
  return flat.length > 24 ? `${flat.slice(0, 24)}…` : flat
}

/** Host capabilities and ready-made derived values the selection actions need */
export interface ConceptActionsDeps {
  getLatest: () => LearnStore
  set: (s: LearnStore) => void
  onToast: (msg: string) => void
  onOpenSettings: () => void
  /** The useAgent copy: runWorkflow / send all go through here */
  agent: AgentApi
  hasKey: boolean
  providerName: string
  /** Derived values for the focused group's document (the Vim `:ask` path / context are computed from it; see askAboutSelection) */
  docSource: DocSource | null
  setCreating: (v: boolean) => void
  /**
   * Open the node-canvas overlay and focus a node (openGoal in useStructOverlay).
   * Clicking a concept does not switch tabs; the landing point is this overlay — see the note
   * on openConcept.
   */
  openOverlay: (goalId: string, focusNodeId?: string | null) => void
}

/** Actions on the body selection. The render layer (NodeNote's selection menu) takes callbacks from the return value. */
export function useConceptActions(deps: ConceptActionsDeps) {
  const { getLatest, set, onToast, onOpenSettings, agent, hasKey, providerName, docSource, setCreating, openOverlay } = deps

  /**
   * "Learn" one concept: **first land it in the node canvas, then aim the camera at it**.
   * Selecting "learn" on a term, AI-written `unyra:learn` links, the concept index below the
   * body, and the concept list on the topology card share this one path (the mechanical
   * alignment work: see learnConceptAlign): the concept aligns to the same-name child
   * document under the host document — reuse it if present, otherwise create a chapter child
   * document on the spot.
   *
   * **No document tab opens**: clicking a concept means "want to see where it hangs in the
   * knowledge structure", not "turn the book to another page". The old openGroupedDoc +
   * activeNodeId/docArea machinery would replace the tab the user is reading, and after closing
   * the overlay they had to find their way back; now everything stays in place, only the
   * node-canvas overlay pops up and focuses the card (openOverlay → structFocusStore → the
   * canvas's focusCard). To read the body, click the card's title in the overlay, going through
   * the topology card's own "open document".
   *
   * The host is resolved in three levels: ① when `opts.at` is set, match by title exactly;
   * if not found, fall back to the current document and say so in the wording; ② when at is
   * unset, first check whether **the parent route declared this concept** (see
   * resolveDeclaredHost) — a "next stop" mentioned in chapter body usually omits at, and the
   * route section is its home; ③ otherwise attach to the current document. The creation
   * location is thus decided by structure, not "whichever tab happened to be open when clicked".
   *
   * **No description is pre-generated here**: an existing same-name document is located
   * directly; otherwise the node is created on the spot with immediate UI feedback, and the
   * Agent fills in the title and description in its own turn (see the built-in workflow
   * "lecture", learn/workflows).
   *
   * A learning route writes only the `unyra:learn` entry and does not pre-build chapter nodes;
   * this path is reached only after a click.
   *
   * rewriteLink: whether to rewrite the term in the host document into a link to the landing
   * document (unyra:nodes/<id>). The unyra:learn link itself is already an entry; rewriting
   * would replace `[名](unyra:learn "说明")` with `[名](unyra:nodes/id)`, dropping the
   * description, so pass false in that case.
   */
  const openConcept = (parentId: string, term: string, opts?: { hint?: string; at?: string; rewriteLink?: boolean }) => {
    const latest = getLatest()
    const parent = nodeById(latest, parentId)
    if (!parent) return
    const trimmed = term.trim()
    if (!trimmed) return
    const hint = opts?.hint?.trim() || undefined
    const resolved = resolveLearnHost(latest, parentId, opts?.at)
    /*
     * Fallback when at is unset: if the parent route declared this concept (the word itself
     * appears in the chapter list), that is its home — a "next stop" in chapter body often
     * omits at; without this check, "continuity" under "limits" would open another card under
     * "limits", while in the route it is actually a chapter of "calculus".
     */
    const declared = opts?.at?.trim() ? null : resolveDeclaredHost(latest, parentId, trimmed)
    const host = nodeById(latest, declared ?? resolved.hostId) ?? parent
    const atMissed = resolved.atMissed
    const r = alignLearnToHostDoc(latest, host.id, trimmed, hint)
    if ('error' in r) {
      onToast(r.error)
      return
    }

    let store = r.store
    // Rewrite the selected "learn" term: replace the word in the host document with a link to the landing document (unyra:nodes/<id>)
    if (opts?.rewriteLink !== false) {
      const parentDoc = docOf(parent, 'teaching')
      const linkedContent = replaceTermWithLink(parentDoc, trimmed, r.nodeId)
      if (linkedContent !== parentDoc) store = updateDoc(store, parentId, linkedContent)
    }
    /*
     * Write only the store; do not touch activeNodeId / activeConversationId / docArea: on this
     * overlay path the tab must stay on the document the user was reading (replacing the tab
     * means turning the book for them).
     */
    if (store !== latest) set(store)
    setCreating(false)

    // at was set but the host was not found: the flow proceeds (fall back to the current document), the wording says so, and the AI writes it correctly next time
    const fallbackNote = atMissed ? t('; link host "{0}" not found, attached under current document', atMissed) : ''
    if (!r.createdDoc) {
      // A same-name node already exists under the host document: locate only, do not restart the lecture
      onToast(t('Located "{0}" in the node universe', trimmed) + fallbackNote)
    } else {
      onToast(t('Created sub-document "{0}" and located it in the node universe', trimmed) + fallbackNote)
    }
    /*
     * Land first, then aim the camera: the overlay computes the card position from the **new
     * store**; reversed order would focus a card not yet in the graph. When the overlay is
     * already open, this only swaps the focus target (nonce increments), no flash-then-close.
     */
    openOverlay(host.goalId, r.nodeId)

    if (!r.createdDoc) return
    if (!hasKey) return
    /*
     * The lecture starts from an external trigger (viaGroup); the real conversation is
     * re-ensured by runWorkflow according to the claimed role. The conversationId here only
     * needs to be "one conversation of this goal", so it is prepared only at this step; a
     * pure-locate click does not conjure an extra conversation.
     */
    const ensured = ensureConversation(store, parent.goalId)
    if (ensured.store !== store) set(ensured.store)
    // The locate hint (if any) goes to the Agent as extra context; the rest (title/description/body) are arranged by it
    agent.runWorkflow('teach-node', {
      target: { goalId: host.goalId, nodeId: r.nodeId, conversationId: ensured.conversationId },
      viaGroup: true,
      hint,
      claimNodeId: r.nodeId,
      params: { target: r.nodeId },
    })
  }

  /**
   * Stable exported entry: the tab-level action cache (LearnWorkspace's noteActionsCache)
   * holds the first-created closure for a long time; openConcept is rebuilt every render, and
   * caching it directly would freeze the then-current hasKey/agent. Forwarding through a ref
   * keeps the cached callback landing on the latest render's implementation.
   */
  const openConceptRef = useRef(openConcept)
  openConceptRef.current = openConcept
  const stableOpenConcept = useCallback(
    (parentId: string, term: string, opts?: { hint?: string; at?: string; rewriteLink?: boolean }) =>
      openConceptRef.current(parentId, term, opts),
    [],
  )

  // Register "click to learn" links: the same alignment path as selecting "learn" (see
  // openConcept); at is passed through to the host. No dependency array: re-attach after every
  // render so the callback always closes over the latest store/agent state.
  useEffect(() => {
    setLearnLinkHandler((term, hint, at) => {
      const parentId = getLatest().activeNodeId
      if (parentId) void stableOpenConcept(parentId, term, { hint, at, rewriteLink: false })
    })
    return () => setLearnLinkHandler(null)
  })

  /**
   * "Understand": a small tool-carrying Agent explains this word clearly and attaches the
   * follow-up entry to the gloss.
   *
   * Unlike the old one-shot request, the model first read_selection to fetch the selection and
   * tab context, then write_explanation to land one gloss; the tab context is sent along by
   * NodeNote at the selection. Re-understanding the same word clears old follow-ups (thread:
   * []), avoiding old and new glosses mixing in one conversation.
   */
  const understandConcept = (
    nodeId: string,
    term: string,
    occurrence?: number,
    snippet?: string,
    tab?: UnderstandTabContext,
    anchor?: AnnotationAnchor,
  ) => {
    const s = getLatest()
    const node = nodeById(s, nodeId)
    if (!node) return
    if (!hasKey) {
      onToast(t('Explaining needs AI — set the {0} API Key in Settings first', providerName))
      onOpenSettings()
      return
    }
    onToast(t('Looking into "{0}"…', termLabel(term)))
    const request: UnderstandRequest = {
      term,
      tab: tab ?? {
        kind: 'doc',
        title: node.title,
        surroundings: snippet ? snippet.slice(0, UNDERSTAND_SELECTION_MAX_CHARS) : '',
      },
    }
    void generateUnderstandGloss({
      request,
      onWrite: () => {
        // During generation this annotation does not exist yet; it is written once below
      },
    })
      .then(({ body, kind }) => {
        if (!nodeById(getLatest(), nodeId)) return
        const anchorOf = anchor ?? { type: 'term' as const, term, occurrence }
        const latest = nodeById(getLatest(), nodeId)
        const existing = latest?.annotations.find(
          (a) => annotationAnchorKey(annotationAnchorOf(a)) === annotationAnchorKey(anchorOf),
        )
        const gloss = createGloss({ body, kind, source: 'ai' })
        if (existing) {
          // Ask the AI to gloss the same spot again: append one gloss and set it primary; the old gloss stays for comparison
          const merged = withPrimaryGloss(withGloss(existing, gloss), gloss.id)
          set(
            updateAnnotation(getLatest(), nodeId, annotationDomKey(existing), {
              glosses: merged.glosses,
              primaryGlossId: merged.primaryGlossId,
              body: merged.body,
              kind: 'note',
            }),
          )
        } else {
          set(
            addAnnotation(getLatest(), nodeId, {
              term,
              body,
              kind: 'note',
              anchor: anchorOf,
              glosses: [gloss],
              primaryGlossId: gloss.id,
            }),
          )
        }
        onToast(t('Added AI definition for "{0}"', termLabel(term)))
      })
      .catch((err: unknown) => {
        onToast(err instanceof Error ? err.message : t('Definition failed; try again'))
      })
  }

  /* ---------- Select text → write one's own annotation (Markdown supported, editable and deletable) ---------- */

  const saveAnnotation = (
    nodeId: string,
    term: string,
    body: string,
    style?: AnnotationStyle,
    occurrence?: number,
    anchor?: AnnotationAnchor,
    existingId?: string,
  ) => {
    const node = nodeById(getLatest(), nodeId)
    if (!node) return
    const existing = existingId ? node.annotations.find((a) => annotationDomKey(a) === existingId) : undefined
    if (existing) {
      set(updateAnnotation(getLatest(), nodeId, annotationDomKey(existing), { body, style: style ?? null }))
    } else {
      set(
        addAnnotation(getLatest(), nodeId, {
          term,
          body,
          kind: 'note',
          anchor: anchor ?? { type: 'term', term, occurrence: occurrence ?? 0 },
          ...(style ? { style } : {}),
        }),
      )
    }
    if (body) {
      onToast(existing ? t('Updated the annotation on "{0}"', term) : t('Added an annotation on "{0}"', term))
    } else {
      onToast(existing ? t('Updated highlight on "{0}"', term) : t('Highlighted "{0}"', term))
    }
  }

  const deleteAnnotation = (nodeId: string, id: string, silent = false, term = '') => {
    set(removeAnnotation(getLatest(), nodeId, id))
    if (!silent) onToast(t('Removed the annotation on "{0}"', term || t('This entry')))
  }

  /** Follow-up window write-back: touch only this annotation (gloss list / primary gloss / global mark may all change) */
  const updateUnderstand = (
    nodeId: string,
    id: string,
    patch: AnnotationPatch,
  ) => {
    set(updateAnnotation(getLatest(), nodeId, id, patch))
  }

  /**
   * Node-level actions for the document area: gloss panel write-back and the landing point of
   * the body concept index. Returned packaged so LearnWorkspace spreads one line instead of
   * writing one destructuring entry per callback.
   */
  const understandActions = (nodeId: string) => ({
    onLearnConcept: (term: string, hint?: string, at?: string) =>
      void stableOpenConcept(nodeId, term, { hint, at, rewriteLink: false }),
    onUpdateAnnotation: (id: string, patch: AnnotationPatch) =>
      updateUnderstand(nodeId, id, patch),
  })

  /* ---------- Select a passage → ask the AI in place ---------- */

  /**
   * "Ask": used by Vim `:ask` and other entries. NodeNote maps the position onto source
   * offsets on the rendered DOM and sends them along (see lib/sourceMap); this only assembles
   * the context. Only the position is given, the selection content is not restated — the Agent
   * fetches it itself via the node object (saves tokens, and what it reads is always the
   * document's current real content).
   */
  const askAboutSelection = (
    nodeId: string,
    payload: { question: string; text: string; start?: number; end?: number },
  ) => {
    const { question, text, start, end } = payload
    if (!hasKey) {
      onToast(t('Asking needs AI — set the {0} API Key in Settings first', providerName))
      onOpenSettings()
      return
    }
    const node = nodeById(getLatest(), nodeId)
    if (!node) return
    /**
     * Which document the selection comes from: **decided by the active tab** (see docSource in
     * the host), no longer by the node's "current document" field — once a node has multiple
     * notes, only the tab can say what "current" is. When unavailable (local file tab etc.),
     * treat it as a teaching document. When the selection lands on a note, hand the model that
     * note's node uuid directly (a note is an independent node object, not in the document
     * node's content).
     */
    const kind: DocKind = docSource?.kind ?? 'teaching'
    const noteName = docSource?.note
    const docText = docSource?.content ?? ''
    const docName = kind === 'note' ? (noteName ? 'Note "' + noteName + '"' : 'Note') : 'Study document'
    const targetUuid = kind === 'note' && noteName ? getNoteNodesOfDoc(getLatest(), nodeId).find((x) => x.title === noteName)?.id : nodeId
    const located = typeof start === 'number' && typeof end === 'number' && end > start
    // The quote is stored into the message: shown as a citation in the bubble, clickable to return to the document and highlight this passage
    const quote = located ? { text: text.slice(0, 300), start, end } : { text: text.slice(0, 300) }
    let context: string
    if (located && targetUuid) {
      const line = offsetToLineCol(docText, start).line
      context =
        `[Selected passage] I selected a passage in ${docName}; its character range in the source is ` +
        `[${start}, ${end}) (left-closed, right-open, around line ${line}, ${end - start} chars in total). ` +
        `Fetch the node with api.node.get('${targetUuid}') and await n.content to read the full text; locate this passage by line number and the quote below. ` +
        `If you need to edit it, write back the whole document with api.node.update(uuid, { data }) after reading and changing it (first await api.node.help(kind) to see how this node type is written). ` +
        `Please answer my question about this passage.`
    } else {
      context =
        `[Selected passage] I selected rendered content in ${docName}, but it could not be mapped back to the source ` +
        `(it may span structures such as code blocks). First read through ${docName} via the node object ` +
        (targetUuid ? `(api.node.get('${targetUuid}'), then await n.content)` : '(api.node.list to find it, then get and await n.content)') +
        ` before answering my question.`
    }
    const s = getLatest()
    const convId = resolveDisplayedConversation(s, node.goalId)
    agent.send(question, {
      context,
      quote,
      ...(convId ? { target: { goalId: node.goalId, nodeId: node.id, conversationId: convId } } : {}),
    })
    onToast(t('Asked about the selection; see the role roster tab for the reply'))
  }

  /* ---------- The same actions on the web tab (data lands on the web card's annotations) ---------- */

  /**
   * Web "annotation / mark": the same write entry as the document page (addAnnotation); an
   * empty body is a mark. Term and occurrence index are computed and sent by the page side —
   * a web page has no source text to map, so only "word + occurrence" works (see
   * shared/webMarks).
   */
  const saveWebAnnotation = (
    nodeId: string,
    input: {
      term: string
      body: string
      style?: AnnotationStyle
      occurrence?: number
      anchor: AnnotationAnchor
      id?: string
      existingId?: string
    },
  ) => {
    const node = nodeById(getLatest(), nodeId)
    if (!node) return
    const existing = input.existingId
      ? node.annotations.find((a) => annotationDomKey(a) === input.existingId)
      : undefined
    if (existing) {
      set(updateAnnotation(getLatest(), nodeId, annotationDomKey(existing), {
        body: input.body,
        style: input.style ?? existing.style ?? null,
      }))
      if (input.body) onToast(t('Updated the annotation on "{0}"', input.term))
      else onToast(t('Updated highlight on "{0}"', input.term))
      return
    }
    set(
      addAnnotation(getLatest(), nodeId, {
        term: input.term,
        body: input.body,
        kind: 'note',
        anchor: input.anchor,
        ...(input.style ? { style: input.style } : {}),
        ...(input.id ? { id: input.id } : {}),
      }),
    )
    onToast(input.body ? t('Added an annotation on "{0}"', input.term) : t('Highlighted'))
  }

  /*
   * The three in-page web tab marks (mark / annotation / understand): the same actions and
   * data as the document page (see components/learn/web/useWebMarks and Annotation in
   * learn/types). Registered here rather than in the workspace because these actions and the
   * toast already belong to this file; the page side looks them up by nodeId.
   */
  useEffect(() => {
    setWebAnnotProvider({
      // Web tabs must also inject "title + URL" into the gloss prompt; otherwise the model sees only an isolated word
      understand: (nodeId, term, occurrence, snippet, anchor) => {
        const node = nodeById(getLatest(), nodeId)
        const rec = getNode(getLatest(), nodeId)
        understandConcept(nodeId, term, occurrence, snippet, {
          kind: 'web',
          title: node?.title ?? '',
          detail: rec?.kind === 'web' ? ((rec.data as { url?: string }).url ?? '') : '',
          surroundings: snippet,
        }, anchor)
      },
      save: saveWebAnnotation,
      update: (nodeId, annotation) => {
        if (!annotation.id) return
        set(
          updateAnnotation(getLatest(), nodeId, annotation.id, {
            glosses: annotation.glosses ?? [],
            primaryGlossId: annotation.primaryGlossId,
            firstGlossId: annotation.firstGlossId,
            body: annotation.body,
            kind: 'note',
            style: annotation.style ?? null,
          }),
        )
      },
      remove: (nodeId, id, silent) => deleteAnnotation(nodeId, id, silent),
      warn: onToast,
    })
    return () => setWebAnnotProvider(null)
  })

  return {
    openConcept: stableOpenConcept,
    understandConcept,
    understandActions,
    updateUnderstand,
    saveAnnotation,
    deleteAnnotation,
    askAboutSelection,
    saveWebAnnotation,
  }
}
