/**
 * Node claim (exclusive editing ownership).
 *
 * A claim is a lease on **writes**, not a lock on viewing for its owner: while agent A holds a
 * card, agent B neither reads its body nor writes it; B must ask A in private chat and A must
 * release. Claims live on the node record itself (`NodeRecord.claim`) so they survive reloads and
 * are visible in the topology without a second table.
 */
import type { LearnStore } from '../types'
import { applyGraph, graphOf } from './storeGraph'
import type { NodeClaim, NodeRecord } from './model'
import type { V4GraphSlice } from './types'

export interface ClaimActor {
  id: string
  name: string
  voice?: string
  /** Resolved avatar id (turtle image or icon), shown on the topology card */
  avatarId?: string
}

/** Receipt view: claimMode is always present; claimedByCurrentWork is relative to the reader. */
export interface ClaimView extends NodeClaim {
  claimMode: NonNullable<NodeClaim['claimMode']>
  claimedByCurrentWork?: boolean
}

export function claimViewOf(claim: NodeClaim | undefined, actor?: ClaimActor | null): ClaimView | undefined {
  if (!claim) return undefined
  return {
    ...claim,
    claimMode: claim.claimMode ?? 'agent',
    ...(actor ? { claimedByCurrentWork: claim.agentId === actor.id } : {}),
  }
}

export type SliceClaimResult =
  | { ok: true; state: V4GraphSlice; claim: NodeClaim }
  | { ok: false; error: string; claimedBy?: NodeClaim }

export type StoreClaimResult =
  | { ok: true; store: LearnStore; claim: NodeClaim }
  | { ok: false; error: string; claimedBy?: NodeClaim }

export type StoreReleaseResult =
  | { ok: true; store: LearnStore }
  | { ok: false; error: string; claimedBy?: NodeClaim }

/** Same agent entity: a work turn and its role share one id, so they may continue each other's edit. */
export function sameClaimActor(claim: NodeClaim | undefined, actor: ClaimActor | null | undefined): boolean {
  return !!claim && !!actor && claim.agentId === actor.id
}

export function claimNodeInSlice(
  state: V4GraphSlice,
  id: string,
  actor: ClaimActor,
  now = Date.now(),
  mode: NonNullable<NodeClaim['claimMode']> = 'agent',
): SliceClaimResult {
  const node = state.nodes[id]
  if (!node) return { ok: false, error: `Node ${id} does not exist` }
  if (node.claim) {
    if (node.claim.agentId === actor.id) return { ok: true, state, claim: node.claim }
    return {
      ok: false,
      error: `Node "${node.title}" is already claimed by ${node.claim.agentName} and cannot be written; ask that agent in private chat and wait for it to release the node.`,
      claimedBy: node.claim,
    }
  }
  const claim: NodeClaim = {
    agentId: actor.id,
    agentName: actor.name,
    claimMode: mode,
    ...(actor.voice ? { agentVoice: actor.voice } : {}),
    ...(actor.avatarId ? { avatarId: actor.avatarId } : {}),
    at: now,
  }
  const next = { ...node, claim, updatedAt: now } as NodeRecord
  return {
    ok: true,
    state: { ...state, nodes: { ...state.nodes, [id]: next } },
    claim,
  }
}

export function releaseNodeInSlice(
  state: V4GraphSlice,
  id: string,
  actor: ClaimActor,
  now = Date.now(),
): { ok: true; state: V4GraphSlice } | { ok: false; error: string; claimedBy?: NodeClaim } {
  const node = state.nodes[id]
  if (!node) return { ok: false, error: `Node ${id} does not exist` }
  if (!node.claim) return { ok: true, state }
  if (node.claim.agentId !== actor.id) {
    return {
      ok: false,
      error: `Node "${node.title}" is claimed by ${node.claim.agentName}; only that agent can release it.`,
      claimedBy: node.claim,
    }
  }
  const next = { ...node, updatedAt: now } as NodeRecord
  delete (next as { claim?: NodeClaim }).claim
  return { ok: true, state: { ...state, nodes: { ...state.nodes, [id]: next } } }
}

export function claimNodeInStore(
  store: LearnStore,
  id: string,
  actor: ClaimActor,
  now = Date.now(),
  mode: NonNullable<NodeClaim['claimMode']> = 'agent',
): StoreClaimResult {
  const r = claimNodeInSlice(graphOf(store), id, actor, now, mode)
  if (!r.ok) return r
  return { ok: true, store: applyGraph(store, r.state), claim: r.claim }
}

export function releaseNodeInStore(
  store: LearnStore,
  id: string,
  actor: ClaimActor,
  now = Date.now(),
): StoreReleaseResult {
  const r = releaseNodeInSlice(graphOf(store), id, actor, now)
  if (!r.ok) return r
  return { ok: true, store: applyGraph(store, r.state) }
}

/** System-triggered writes (canvas buttons) claim on the agent's behalf before dispatch. */
export function systemClaimNodeInStore(
  store: LearnStore,
  id: string,
  actor: ClaimActor,
  now = Date.now(),
): StoreClaimResult {
  return claimNodeInStore(store, id, actor, now, 'system')
}