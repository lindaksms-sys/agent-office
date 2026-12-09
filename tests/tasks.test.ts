import { describe, expect, it } from 'vitest'
import { boardColumns } from '../src/shared/tasks'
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
