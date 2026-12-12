import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { getAgent } from '@shared/agents'
import { boardColumns, pendingFollowUp, unassignedWait } from '@shared/tasks'
import type { Task } from '@shared/types'
import { EMPTY_TASKS, useOffice } from '../store'
import { MEETING_BOARD } from './layout'

/** Pixels on the screen's texture. Same shape as the screen itself. */
const W = 1840
const H = 840
const FONT = 'Inter, "Segoe UI", system-ui, sans-serif'

const HEADER = 104
const MARGIN = 32
const GAP = 24
const COLUMN_HEAD = 76
const CARD_H = 112
const CARD_GAP = 12
/** How many cards fit in one column. */
const MAX_CARDS = 5

/** Cuts text to fit a width, ending in an ellipsis when something had to go. */
function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text
  let cut = text
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1)
  return `${cut.trimEnd()}…`
}

/** Splits a title over two lines at most. */
function twoLines(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const words = text.trim().split(/\s+/)
  let first = ''
  let used = 0
  for (const word of words) {
    const next = first ? `${first} ${word}` : word
    if (ctx.measureText(next).width > width) break
    first = next
    used++
  }
  // A single word too long for the line gets cut rather than pushed down.
  if (used === 0) return [fit(ctx, text.trim(), width)]
  if (used === words.length) return [first]
  return [first, fit(ctx, words.slice(used).join(' '), width)]
}

/** The small line under a task's title: who has it and anything worth flagging. */
function cardNote(task: Task, autopilot: boolean): { text: string; colour: string } {
  const agent = getAgent(task.workedBy ?? task.assignee ?? '')
  const who = agent ? agent.name : 'Anyone free'
  const wait = unassignedWait(task, autopilot)
  if (wait?.reason === 'autopilot-off') return { text: 'Waiting: Autopilot is off', colour: '#f5c451' }
  if (wait) return { text: 'Waiting: no matching agent', colour: '#f5c451' }
  if (task.status === 'failed') return { text: `${who} · failed`, colour: '#ff8a80' }
  if (pendingFollowUp(task)) return { text: `${who} · follow-up`, colour: '#9aa7ba' }
  return { text: who, colour: '#9aa7ba' }
}

function drawBoard(ctx: CanvasRenderingContext2D, tasks: Task[], autopilot: boolean): void {
  ctx.fillStyle = '#0e1219'
  ctx.fillRect(0, 0, W, H)

  // Header: title on the left, a one-line summary on the right.
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillStyle = '#f2f5f9'
  ctx.font = `700 52px ${FONT}`
  ctx.fillText('Task board', MARGIN + 6, HEADER / 2 + 4)
  const working = tasks.filter((t) => t.status === 'in-progress').length
  const waiting = tasks.filter((t) => t.status === 'awaiting-approval').length
  ctx.textAlign = 'right'
  ctx.fillStyle = '#9aa7ba'
  ctx.font = `400 32px ${FONT}`
  ctx.fillText(
    tasks.length === 0 ? 'Nothing on the board yet' : `${working} in progress · ${waiting} waiting for your OK`,
    W - MARGIN - 6,
    HEADER / 2 + 6
  )

  const columns = boardColumns(tasks)
  const colW = (W - MARGIN * 2 - GAP * (columns.length - 1)) / columns.length
  columns.forEach((col, i) => {
    const x = MARGIN + i * (colW + GAP)
    ctx.fillStyle = '#171c26'
    ctx.beginPath()
    ctx.roundRect(x, HEADER, colW, H - HEADER - MARGIN, 18)
    ctx.fill()

    ctx.textAlign = 'left'
    ctx.fillStyle = '#d7dde7'
    ctx.font = `600 34px ${FONT}`
    ctx.fillText(col.title, x + 22, HEADER + COLUMN_HEAD / 2 + 2)
    ctx.textAlign = 'right'
    ctx.fillStyle = '#7d8aa0'
    ctx.fillText(String(col.tasks.length), x + colW - 22, HEADER + COLUMN_HEAD / 2 + 2)

    // When there are too many, the last slot says how many more there are.
    const shown = col.tasks.length > MAX_CARDS ? col.tasks.slice(0, MAX_CARDS - 1) : col.tasks
    shown.forEach((task, row) => {
      const cx = x + 14
      const cy = HEADER + COLUMN_HEAD + row * (CARD_H + CARD_GAP)
      const cw = colW - 28
      const agent = getAgent(task.workedBy ?? task.assignee ?? '')
      ctx.fillStyle = '#232b3a'
      ctx.beginPath()
      ctx.roundRect(cx, cy, cw, CARD_H, 12)
      ctx.fill()
      ctx.fillStyle = agent?.colour ?? '#5b6577'
      ctx.beginPath()
      ctx.roundRect(cx, cy, 10, CARD_H, [12, 0, 0, 12])
      ctx.fill()

      ctx.textAlign = 'left'
      ctx.fillStyle = '#f2f5f9'
      ctx.font = `600 30px ${FONT}`
      const lines = twoLines(ctx, task.title, cw - 44)
      lines.forEach((line, n) => ctx.fillText(line, cx + 26, cy + 28 + n * 34))
      const note = cardNote(task, autopilot)
      ctx.fillStyle = note.colour
      ctx.font = `400 24px ${FONT}`
      ctx.fillText(fit(ctx, note.text, cw - 44), cx + 26, cy + CARD_H - 20)
    })
    if (shown.length < col.tasks.length) {
      ctx.textAlign = 'left'
      ctx.fillStyle = '#9aa7ba'
      ctx.font = `400 26px ${FONT}`
      const y = HEADER + COLUMN_HEAD + shown.length * (CARD_H + CARD_GAP) + CARD_H / 2
      ctx.fillText(`+ ${col.tasks.length - shown.length} more`, x + 40, y)
    }
  })
}

/** Everything the screen shows about the tasks, as one string, so it's redrawn only when that changes. */
function boardKey(tasks: Task[], autopilot: boolean): string {
  return (autopilot ? 'autopilot\n' : '') + tasks
    .map((t) => [t.id, t.status, t.title, t.workedBy ?? t.assignee ?? '', pendingFollowUp(t) ? 1 : 0, t.updatedAt].join('|'))
    .join('\n')
}

/**
 * The big screen on the meeting room wall. It shows the live task board, and clicking it
 * brings the camera over for a proper look.
 */
export function MeetingBoard() {
  const tasks = useOffice((s) => s.snap?.tasks ?? EMPTY_TASKS)
  const lookAt = useOffice((s) => s.lookAt)
  const autopilot = useOffice((s) => !!s.snap?.settings.autopilot)
  const key = boardKey(tasks, autopilot)

  const screen = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')!
    const texture = new THREE.CanvasTexture(canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 8
    return { ctx, texture }
  }, [])
  useEffect(() => () => screen.texture.dispose(), [screen])

  useEffect(() => {
    const snap = useOffice.getState().snap
    drawBoard(screen.ctx, snap?.tasks ?? EMPTY_TASKS, !!snap?.settings.autopilot)
    screen.texture.needsUpdate = true
  }, [screen, key])

  const { x, y, z, width, height } = MEETING_BOARD
  return (
    <group position={[x, y, z]} rotation={[0, -Math.PI / 2, 0]}>
      {/* casing */}
      <mesh position={[0, 0, -0.05]} castShadow>
        <boxGeometry args={[width + 0.16, height + 0.16, 0.08]} />
        <meshStandardMaterial color="#101217" roughness={0.5} />
      </mesh>
      <mesh
        onClick={(e) => {
          e.stopPropagation()
          lookAt('board')
        }}
        onPointerOver={(e) => {
          e.stopPropagation()
          document.body.style.cursor = 'pointer'
        }}
        onPointerOut={() => {
          document.body.style.cursor = ''
        }}
      >
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={screen.texture} toneMapped={false} />
      </mesh>
    </group>
  )
}
