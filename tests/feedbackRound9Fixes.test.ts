import { describe, expect, it } from 'vitest'
import { createTaskOps } from '../src/agent/work/task'
import { workRecycleDigest } from '../src/agent/work/recycleDigest'
import { buildWorkInboundBody } from '../src/agent/roleWork/inboundBody'
import type { WorkSession, WorkTask } from '../src/agent/types'

function taskWith(todos: WorkTask['todos']): WorkTask {
  return {
    id: 'task-1',
    title: 'Deliver exam',
    description: '',
    status: 'open',
    todos,
    createdAt: 1,
    source: 'agent',
    forceWakes: 0,
  }
}

describe('harness feedback round 9', () => {
  it('task.submit auto-completes a sole trailing delivery todo without hiding other pending items', () => {
    let task = taskWith([
      { index: 0, title: 'Read source', description: '', flag: true, comment: '' },
      { index: 1, title: 'Close and deliver', description: '', flag: false, comment: '' },
    ])
    const ops = createTaskOps(
      () => task,
      (next) => {
        task = next
      },
      () => 'next-id',
    )
    const res = ops.submit()
    expect(res.ok).toBe(true)
    expect(res.status).toBe('submitted')
    expect(res.autoCompleted).toEqual([1])
    expect(task.todos[1]!.flag).toBe(true)
    expect(task.todos[1]!.comment).toContain('auto-closed')

    let blocked = taskWith([
      { index: 0, title: 'Write handout', description: '', flag: false, comment: '' },
      { index: 1, title: 'Close and deliver', description: '', flag: true, comment: '' },
    ])
    const ops2 = createTaskOps(
      () => blocked,
      (next) => {
        blocked = next
      },
      () => 'next-id',
    )
    const res2 = ops2.submit()
    expect(res2.ok).toBe(false)
    expect(res2.pending).toEqual([0])
  })

  it('dispatch header carries the work name so the work can identify itself', () => {
    const body = buildWorkInboundBody({
      roleText: 'do it',
      roleName: 'tutor',
      workName: 'Exam paper · Limits',
      sentAt: Date.UTC(2026, 11, 23, 8, 0, 0),
    })
    expect(body).toContain('| work "Exam paper · Limits"]')
  })

  it('recycled work digest carries structured delivery and execute timeline', () => {
    const work: WorkSession = {
      id: 'w-old',
      name: 'Lesson designer',
      roleId: 'designer',
      roleConversationId: 'c1',
      status: 'idle',
      runs: 2,
      createdAt: Date.UTC(2026, 11, 23, 7, 0, 0),
      lastActiveAt: Date.UTC(2026, 11, 23, 7, 20, 0),
      runtimeMs: 502_000,
      systemPrompt: '',
      messages: [],
      delivery: {
        files: [{ path: '@files/limit.html', action: 'created' }],
        sources: [{ title: 'MIT OCW', url: 'https://ocw.mit.edu/x' }],
      },
      execTrace: [
        { at: Date.UTC(2026, 11, 23, 7, 10, 0), title: 'write file', endedAt: Date.UTC(2026, 11, 23, 7, 10, 2), durationMs: 2000, ok: true },
      ],
      task: taskWith([
        { index: 0, title: 'Write file', description: '', flag: true, comment: 'saved @files/limit.html' },
        { index: 1, title: 'Close and deliver', description: '', flag: true, comment: '' },
      ]),
    }
    const digest = workRecycleDigest(work)
    expect(digest).toContain('Recycled work history')
    expect(digest).toContain('@files/limit.html')
    expect(digest).toContain('MIT OCW')
    expect(digest).toContain('write file')
    expect(digest).toContain('runs=2')
  })
})