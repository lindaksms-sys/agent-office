import { describe, expect, it } from 'vitest'
import { boardColumns, unassignedWait } from '../src/shared/tasks'
import type { Task, TaskStatus } from '../src/shared/types'

function task(id: string, status: TaskStatus, updatedAt: number): Task {
  return {
    id,
    title: id,
    brief: '',
    assignee: null,
    workedBy: null,
    tags: [],
    status,
    output: '',
    followUps: [],
    createdAt: 0,
    updatedAt
  }
}

describe('boardColumns', () => {
  it('puts every task in exactly one column', () => {
    const tasks = [
      task('a', 'backlog', 1),
      task('b', 'in-progress', 2),
      task('c', 'awaiting-approval', 3),
      task('d', 'done', 4),
      task('e', 'failed', 5)
    ]
    const columns = boardColumns(tasks)
    expect(columns.map((c) => c.title)).toEqual(['To do', 'In progress', 'Needs your OK', 'Done'])
    expect(columns.map((c) => c.tasks.map((t) => t.id))).toEqual([['a'], ['b'], ['c'], ['e', 'd']])
  })

  it('lists the most recently changed task first and leaves the original list alone', () => {
    const tasks = [task('old', 'done', 1), task('new', 'done', 9), task('middle', 'done', 5)]
    expect(boardColumns(tasks)[3].tasks.map((t) => t.id)).toEqual(['new', 'middle', 'old'])
    expect(tasks.map((t) => t.id)).toEqual(['old', 'new', 'middle'])
  })
})

describe('unassignedWait', () => {
  const base = task('t', 'backlog', 1)
  it('flags an unassigned task while Autopilot is off and suggests the agent whose skills fit', () => {
    const wait = unassignedWait({ ...base, tags: ['social'] }, false)
    expect(wait?.reason).toBe('autopilot-off')
    expect(wait?.suggested?.id).toBe('social')
  })
  it('still flags it with no suggestion when no tags match', () => {
    expect(unassignedWait({ ...base, tags: ['knitting'] }, false)).toEqual({ reason: 'autopilot-off', suggested: null })
  })
  it('says nothing once Autopilot is on and someone matches', () => {
    expect(unassignedWait({ ...base, tags: ['research'] }, true)).toBeNull()
  })
  it('flags a task nobody matches even with Autopilot on', () => {
    expect(unassignedWait({ ...base, tags: [] }, true)).toEqual({ reason: 'no-match', suggested: null })
  })
  it('leaves assigned, started and returning work alone', () => {
    expect(unassignedWait({ ...base, assignee: 'x' }, false)).toBeNull()
    expect(unassignedWait(task('t', 'in-progress', 1), false)).toBeNull()
    expect(unassignedWait({ ...base, workedBy: 'x', cloud: { sessionId: 's' } as never }, false)).toBeNull()
    expect(
      unassignedWait({ ...base, workedBy: 'x', status: 'backlog', followUps: [{ ask: 'more', reply: '', askedAt: 1 }] }, false)
    ).toBeNull()
  })
})
