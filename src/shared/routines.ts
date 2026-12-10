import type { AgentId, NewRoutineInput, Routine, RoutineWhen } from './types'

/** The most routines the office keeps. Each one can spend money by itself, so the list is kept short. */
export const ROUTINES_MAX = 20
export const ROUTINE_TITLE_LIMIT = 80
export const ROUTINE_BRIEF_LIMIT = 4000

export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const

const whole = (value: unknown, min: number, max: number): number | null => {
  const n = Number(value)
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

/** Checks what the user typed for a routine. Gives back the tidy version, or a sentence saying what's wrong. */
export function cleanRoutine(input: Partial<NewRoutineInput> | null | undefined, agentIds: AgentId[]): NewRoutineInput | string {
  const title = String(input?.title ?? '').trim().slice(0, ROUTINE_TITLE_LIMIT)
  if (!title) return 'Give the routine a name.'
  const agent = String(input?.agent ?? '')
  if (!agentIds.includes(agent)) return 'Choose who does it.'
  const when = input?.when
  const every = when?.every
  if (every !== 'day' && every !== 'weekdays' && every !== 'week') return 'Choose how often it runs.'
  const hour = whole(when?.hour, 0, 23)
  const minute = whole(when?.minute, 0, 59)
  if (hour === null || minute === null) return 'Choose a time of day.'
  const day = every === 'week' ? whole(when?.day, 0, 6) : 0
  if (day === null) return 'Choose a day of the week.'
  return { title, brief: String(input?.brief ?? '').trim().slice(0, ROUTINE_BRIEF_LIMIT), agent, when: { every, day, hour, minute } }
}

const two = (n: number) => String(n).padStart(2, '0')

/** "Every weekday at 08:00". */
export function describeWhen(when: RoutineWhen): string {
  const time = `${two(when.hour)}:${two(when.minute)}`
  if (when.every === 'day') return `Every day at ${time}`
  if (when.every === 'weekdays') return `Every weekday at ${time}`
  return `Every ${DAYS[when.day] ?? DAYS[1]} at ${time}`
}

/** The same schedule as a five-field cron line: minute, hour, day of month, month, day of week. */
export function cronFor(when: RoutineWhen): string {
  const days = when.every === 'day' ? '*' : when.every === 'weekdays' ? '1-5' : String(when.day)
  return `${when.minute} ${when.hour} * * ${days}`
}

const runsOn = (when: RoutineWhen, day: number): boolean =>
  when.every === 'day' || (when.every === 'weekdays' ? day >= 1 && day <= 5 : day === when.day)

/** The first time the routine is due after the given moment, by this computer's clock. */
export function nextRun(when: RoutineWhen, after: number): number {
  const at = new Date(after)
  at.setHours(when.hour, when.minute, 0, 0)
  // Eight days covers a weekly routine whose time today has just gone.
  for (let i = 0; i < 8; i++) {
    if (at.getTime() > after && runsOn(when, at.getDay())) return at.getTime()
    at.setDate(at.getDate() + 1)
    at.setHours(when.hour, when.minute, 0, 0)
  }
  return at.getTime()
}

/** True when a time for the routine has come round since it last ran, or since it was made or switched on. */
export function isDue(routine: Pick<Routine, 'on' | 'when' | 'dueFrom'>, now: number): boolean {
  return routine.on && nextRun(routine.when, routine.dueFrom) <= now
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "10 Dec". */
export function runDay(at: number): string {
  const day = new Date(at)
  return `${day.getDate()} ${MONTHS[day.getMonth()]}`
}

/** What a run of the routine is called on the task board: "Find five leads (10 Dec)". */
export function runTitle(routine: Pick<Routine, 'title'>, at: number): string {
  return `${routine.title} (${runDay(at)})`
}
