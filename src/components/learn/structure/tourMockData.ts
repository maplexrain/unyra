/**
 * Node-universe onboarding tutorial mock data:
 * injected into the canvas only while tutorial mode is on; cleared right after the
 * tutorial and the user's real data restored. Shows the core learning network at a
 * glance: entry document, summary card, subdocuments, exam papers, note cards and live
 * videos. Display copy is localized through t() at read time so switching the UI
 * language updates the tour without reloading the module.
 */

import { CARD_H, type HeightOf } from '../../../learn/structure'
import { t } from '../../../i18n'
import type { CanvasEdge, CanvasView, CardView } from './structureView'
import { DOC_BODY_H, examCardHeight, groupCardHeight } from './structureView'

export function buildTourMockCards(): CardView[] {
  return [
    {
      uuid: 'tour-mock-entry-doc',
      kind: 'doc',
      title: t('Computer Networks Core Guide'),
      subtitle: t('1,420 words'),
      excerpt: t('This course covers the core protocol stack from the physical layer to the application layer, focusing on the TCP/IP handshake, recursive DNS resolution, and the evolution of HTTP/3.'),
      entry: true,
      x: 240,
      y: 180,
    },
    {
      uuid: 'tour-mock-group',
      kind: 'group',
      title: t('Transport Layer Essentials'),
      subtitle: t('3 embedded nodes'),
      members: [
        { uuid: 'tour-mock-group-item-1', title: t('TCP Three-Way Handshake and State Transitions'), kind: 'doc', childCount: 1, createdAt: 0 },
        {
          uuid: 'tour-mock-group-item-2',
          title: t('Sliding Window and Congestion Control'),
          kind: 'file',
          childCount: 0,
          createdAt: 0,
          fileUrl: t('sliding-window-notes.md'),
        },
        { uuid: 'tour-mock-group-item-3', title: t('UDP and QUIC / HTTP3 Features'), kind: 'file', childCount: 0, createdAt: 0, fileUrl: 'udp.pdf' },
      ],
      x: 580,
      y: 100,
    },
    {
      uuid: 'tour-mock-child-doc',
      kind: 'doc',
      title: t('TCP Three-Way Handshake and State Transitions'),
      subtitle: t('2,890 words'),
      excerpt: t('A full sequence analysis of SYN, SYN+ACK, and ACK, plus the state machines of server and client across every stage.'),
      x: 920,
      y: 80,
    },
    {
      uuid: 'tour-mock-exam',
      kind: 'exam',
      title: t('TCP Topic Quiz'),
      subtitle: t('10 questions · 1 attempt'),
      attempts: [{ n: 1, label: t('Graded · 95 pts'), attemptId: 'att-mock-1' }],
      x: 1260,
      y: 60,
    },
    {
      uuid: 'tour-mock-superdoc',
      kind: 'superdoc',
      title: t('TCP Handshake Interactive Simulation'),
      subtitle: t('Rich interactive lab · 1,560 chars'),
      x: 1260,
      y: 200,
    },
    {
      uuid: 'tour-mock-note',
      kind: 'file',
      title: t('Three-Way Handshake Interview Essentials'),
      subtitle: 'MARKDOWN',
      file: { fileKind: 'local', url: t('handshake-interview-notes.md') },
      x: 920,
      y: 260,
    },
    {
      uuid: 'tour-mock-video',
      kind: 'video',
      title: t('Network Protocols Animated Walkthrough'),
      subtitle: t('18 episodes · P1–P6'),
      x: 580,
      y: 360,
    },
  ]
}

export const TOUR_MOCK_EDGES: CanvasEdge[] = [
  { from: 'tour-mock-entry-doc', to: 'tour-mock-child-doc' },
  { from: 'tour-mock-child-doc', to: 'tour-mock-exam' },
  { from: 'tour-mock-child-doc', to: 'tour-mock-superdoc' },
  { from: 'tour-mock-child-doc', to: 'tour-mock-note' },
  { from: 'tour-mock-entry-doc', to: 'tour-mock-video' },
]

/** Geometry only depends on kind/child counts, which stay stable across locales. */
const mockShapeOf = (kind: string, text?: string): { kind: string; text?: string } => ({ kind, text })
const MOCK_SHAPES = new Map<string, { kind: string; text?: string }>([
  ['tour-mock-entry-doc', mockShapeOf('doc', 'x')],
  ['tour-mock-group', mockShapeOf('group')],
  ['tour-mock-child-doc', mockShapeOf('doc', 'x')],
  ['tour-mock-exam', mockShapeOf('exam')],
  ['tour-mock-superdoc', mockShapeOf('superdoc')],
  ['tour-mock-note', mockShapeOf('file')],
  ['tour-mock-video', mockShapeOf('video')],
])

export const tourMockHeightOf: HeightOf = (node: { uuid: string; kind: string }): number => {
  const card = MOCK_SHAPES.get(node.uuid)
  if (!card) return CARD_H
  if (card.kind === 'group') return groupCardHeight(3)
  if (card.kind === 'exam') return examCardHeight(1)
  if (card.kind === 'doc' && card.text) return DOC_BODY_H
  return CARD_H
}

/** Get the tutorial mock-data canvas view */
export function getTourMockCanvas(): CanvasView {
  return {
    cards: buildTourMockCards(),
    edges: TOUR_MOCK_EDGES,
    heightOf: tourMockHeightOf,
  }
}

/** Best centered camera view computed while the tutorial is on */
export function getTourCamera(
  containerW: number,
  containerH: number,
): { x: number; y: number; zoom: number } {
  const w = containerW || 1200
  const h = containerH || 700
  const zoom = Math.min(Math.max(w / 1750, 0.58), 0.85)
  // Mock data center is roughly at x: 880, y: 240
  return {
    x: Math.round(w / 2 - 880 * zoom),
    y: Math.round(h / 2 - 240 * zoom),
    zoom,
  }
}