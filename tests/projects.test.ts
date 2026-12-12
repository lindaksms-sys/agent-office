import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { getAgent } from '../src/shared/agents'
import { answerTool, systemFor, toolSpecs } from '../src/main/agent-tools'
import { attachShot } from '../src/main/media'
import { Orchestrator, type OrchestratorDeps } from '../src/main/orchestrator'
import { deleteProjectFiles, pruneShots, shotPath, storeShot } from '../src/main/project-files'
import type { RunCallbacks } from '../src/main/runner'
import {
  cleanProject,
  findProject,
  findShot,
  PROJECT_LIMITS,
  projectsMentioned,
  projectsNote,
  projectText,
  UP_FRONT_LIMIT
} from '../src/shared/projects'
import { taskWords } from '../src/shared/tasks'
import type { Project, ProjectShot } from '../src/shared/types'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 1, 2, 3])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 9])

const shot = (id: string, caption = ''): ProjectShot => ({ id, name: `${id}.png`, mime: 'image/png', size: 100, caption })

function project(over: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'WhatsApp booking assistant',
    summary: 'An n8n automation that books appointments over WhatsApp',
    brief: 'Built in n8n for five demo businesses, including Kwa Gogo and Mai Tino Hair Studio.',
    links: [{ label: 'Demo video', url: 'https://example.com/demo' }],
    shots: [],
    namePublicly: false,
    createdAt: 1,
    updatedAt: 1,
    ...over
  }
}

const social = getAgent('social')!
const research = getAgent('research')!

function callbacks(projects: Project[], queued: unknown[] = []): RunCallbacks {
  return {
    onStatus: () => {},
    onText: () => {},
    onApprovalRequest: (req) => {
      queued.push(req)
      return 'a1'
    },
    onSaveLead: () => ({ saved: true, total: 1 }),
    getLeads: () => [],
    getProjects: () => projects
  }
}

describe('cleanProject', () => {
  it('tidies what the user typed and drops empty link rows', () => {
    const clean = cleanProject({
      name: '  WhatsApp   bot ',
      summary: 'Books\nappointments',
      brief: 'Line one\r\n\r\n\r\n\r\nLine two   ',
      links: [{ label: '', url: 'https://example.com/a' }, { label: 'x', url: '  ' }],
      namePublicly: 'yes'
    })
    expect(clean).toEqual({
      name: 'WhatsApp bot',
      summary: 'Books appointments',
      brief: 'Line one\n\nLine two',
      links: [{ label: 'example.com', url: 'https://example.com/a' }],
      workflows: [],
      repos: [],
      folders: [],
      namePublicly: false
    })
  })

  it('needs a name and a summary', () => {
    expect(cleanProject({ name: '', summary: 'x' })).toHaveProperty('problem')
    expect(cleanProject({ name: 'x', summary: ' ' })).toHaveProperty('problem')
  })

  it('refuses links that are not web addresses or carry a password', () => {
    expect(cleanProject({ name: 'x', summary: 'y', links: [{ label: '', url: 'javascript:alert(1)' }] })).toHaveProperty('problem')
    expect(cleanProject({ name: 'x', summary: 'y', links: [{ label: '', url: 'file:///etc/passwd' }] })).toHaveProperty('problem')
    expect(cleanProject({ name: 'x', summary: 'y', links: [{ label: '', url: 'https://me:secret@example.com' }] })).toHaveProperty('problem')
  })

  it('keeps linked n8n workflows once each', () => {
    const clean = cleanProject({ name: 'x', summary: 'y', workflows: [{ id: 'w1', name: 'Bookings' }, { id: 'w1', name: 'Again' }, { id: ' ', name: 'blank' }] })
    expect(clean).toMatchObject({ workflows: [{ id: 'w1', name: 'Bookings' }] })
  })

  it('refuses a brief that is too long or has a key in it', () => {
    expect(cleanProject({ name: 'x', summary: 'y', brief: 'a'.repeat(PROJECT_LIMITS.brief + 1) })).toHaveProperty('problem')
    expect(cleanProject({ name: 'x', summary: 'y', brief: 'The n8n api key: abc123' })).toHaveProperty('problem')
  })
})

describe('finding projects', () => {
  const projects = [project(), project({ id: 'p2', name: 'Lead finder', summary: 'Finds leads' })]

  it('spots a project named in a task, whatever the case and punctuation', () => {
    expect(projectsMentioned('Write a post about the whatsapp booking-assistant!', projects).map((p) => p.id)).toEqual(['p1'])
    expect(projectsMentioned('Write a post about leads', projects)).toEqual([])
  })

  it('finds a project an agent asks for by a close enough name', () => {
    expect(findProject('WhatsApp Booking Assistant', projects)?.id).toBe('p1')
    expect(findProject('lead finder project', projects)?.id).toBe('p2')
    expect(findProject('p2', projects)?.id).toBe('p2')
    expect(findProject('', projects)).toBeUndefined()
  })

  it('finds a screenshot by its id across projects', () => {
    const withShot = [project(), project({ id: 'p2', name: 'Other', shots: [shot('shot-aa')] })]
    expect(findShot('shot-aa', withShot)?.project.id).toBe('p2')
    expect(findShot('shot-zz', withShot)).toBeUndefined()
  })

  it('reads only the user\'s own words on a task', () => {
    const words = taskWords({
      title: 'Post',
      brief: 'About the bot',
      followUps: [{ ask: 'Mention Kwa Gogo', reply: 'Agent words', askedAt: 1 }]
    })
    expect(words).toContain('Mention Kwa Gogo')
    expect(words).not.toContain('Agent words')
  })
})

describe('what agents are told', () => {
  it('says nothing about projects when there are none', () => {
    expect(projectsNote([], 'anything', false)).toBe('')
    expect(systemFor(social, { searchLimit: 5 }, false)).not.toContain('<projects>')
    expect(toolSpecs(social, false).map((t) => t.name)).not.toContain('read_project')
  })

  it('lists every project and gives a named one in full', () => {
    const note = projectsNote([project(), project({ id: 'p2', name: 'Lead finder', summary: 'Finds leads' })], 'Post about the WhatsApp booking assistant', false)
    expect(note).toContain('- Lead finder: Finds leads')
    expect(note).toContain('Mai Tino Hair Studio')
    expect(note).toContain('https://example.com/demo')
    expect(note).toContain('call read_project')
  })

  it('asks the agent to read a project when none is named', () => {
    const note = projectsNote([project()], 'Write a post', false)
    expect(note).not.toContain('Mai Tino')
    expect(note).toContain('call read_project with its name')
  })

  it('keeps names out of public posts unless the user ticked the box', () => {
    expect(projectText(project(), false)).toContain("Don't name the businesses")
    expect(projectText(project({ namePublicly: true }), false)).toContain('happy for the businesses and people')
  })

  it('gives everything up front to an agent working away, when it is a reasonable read', () => {
    const small = projectsNote([project(), project({ id: 'p2', name: 'Lead finder', summary: 'Finds leads', brief: 'Secret sauce' })], '', false, true)
    expect(small).toContain('Mai Tino')
    expect(small).toContain('Secret sauce')
    const big = Array.from({ length: 5 }, (_, i) => project({ id: `p${i}`, name: `Project ${i}`, brief: 'x'.repeat(UP_FRONT_LIMIT / 4) }))
    expect(projectsNote(big, '', false, true)).not.toContain('x'.repeat(100))
  })

  it('offers screenshots only when there are some', () => {
    const plain = toolSpecs(social, false, [project()])
    expect(plain.map((t) => t.name)).toContain('read_project')
    expect(plain[0].input_schema.required).not.toContain('screenshot')
    const withShots = toolSpecs(social, false, [project({ shots: [shot('shot-aa', 'The booking chat')] })])
    expect(withShots[0].input_schema.required).toContain('screenshot')
    expect(withShots[0].input_schema.required).toContain('picture')
    expect(toolSpecs(research, false, [project({ shots: [shot('shot-aa')] })])[0].input_schema.required).toContain('screenshot')
  })
})

describe('the tools', () => {
  it('reads a project', async () => {
    const answer = await answerTool(research, 'read_project', { name: 'whatsapp booking assistant' }, callbacks([project()]))
    expect(answer.isError).toBeFalsy()
    expect(answer.content).toContain('Kwa Gogo')
  })

  it('says which projects there are when asked for one that does not exist', async () => {
    const answer = await answerTool(research, 'read_project', { name: 'Nope' }, callbacks([project()]))
    expect(answer.isError).toBe(true)
    expect(answer.content).toContain('"WhatsApp booking assistant"')
  })

  const post = { channel: 'LinkedIn post', destination: 'My feed', content: 'Hello', reason: 'Show the work', picture: '' }

  it('puts a screenshot on a LinkedIn post', async () => {
    const queued: unknown[] = []
    const answer = await answerTool(social, 'request_approval', { ...post, screenshot: 'shot-aa' }, callbacks([project({ shots: [shot('shot-aa')] })], queued))
    expect(answer.queued).toBe(true)
    expect(answer.content).toContain('with the screenshot')
    expect(queued[0]).toMatchObject({ screenshot: 'shot-aa' })
  })

  it('still queues a post that cannot carry a screenshot, and says so', async () => {
    const queued: unknown[] = []
    const answer = await answerTool(
      social,
      'request_approval',
      { ...post, channel: 'Instagram post', screenshot: 'shot-aa' },
      callbacks([project({ shots: [shot('shot-aa')] })], queued)
    )
    expect(answer.queued).toBe(true)
    expect(answer.content).toContain("wasn't attached")
    expect(queued[0]).not.toHaveProperty('screenshot')
  })

  it('sends back a screenshot id that does not exist, queuing nothing', async () => {
    const queued: unknown[] = []
    const answer = await answerTool(social, 'request_approval', { ...post, screenshot: 'shot-zz' }, callbacks([project()], queued))
    expect(answer.isError).toBe(true)
    expect(queued).toHaveLength(0)
  })
})

describe('Projects in the office', () => {
  function setup() {
    const dropped: string[] = []
    const attached: string[] = []
    const run = vi.fn(async (_k: string, _a: unknown, _t: unknown, settings: { projects?: Project[] }, cb: RunCallbacks) => {
      expect(settings.projects?.length).toBe(1)
      expect(cb.getProjects?.()).toHaveLength(1)
      cb.onApprovalRequest({ channel: 'LinkedIn post', destination: 'Feed', content: 'Post', reason: 'Show it', screenshot: 'shot-aa' })
      return { output: 'Done', approvalsRequested: 1 }
    })
    const deps: OrchestratorDeps = {
      agents: [social],
      load: () => ({ tasks: [], approvals: [], settings: { model: 'claude-opus-5-5', effort: 'medium', autopilot: false, searchLimit: 20, blogRules: '' } }),
      save: () => {},
      getApiKey: () => 'key',
      run,
      onChange: () => {},
      attachShot: (approval, projectId, s) => {
        attached.push(`${approval.id}|${projectId}|${s.id}`)
        return { kind: 'image', mime: s.mime, name: s.name, size: s.size }
      },
      dropShot: (projectId, shotId) => dropped.push(`${projectId}/${shotId}`),
      dropProject: (projectId) => dropped.push(projectId)
    }
    return { o: new Orchestrator(deps), run, dropped, attached }
  }

  it('adds, changes and removes a project', () => {
    const { o, dropped } = setup()
    const made = o.saveProject({ name: 'Bot', summary: 'A bot', brief: '', links: [], namePublicly: false })
    if (!('id' in made)) throw new Error(made.problem)
    expect(o.saveProject({ name: 'bot', summary: 'Again', brief: '', links: [], namePublicly: false })).toHaveProperty('problem')
    o.saveProject({ id: made.id, name: 'Bot', summary: 'A better bot', brief: '', links: [], namePublicly: true })
    expect(o.snapshot().projects[0]).toMatchObject({ summary: 'A better bot', namePublicly: true })
    o.deleteProject(made.id)
    expect(o.snapshot().projects).toEqual([])
    expect(dropped).toEqual([made.id])
  })

  it('keeps screenshots up to the limit, with captions', () => {
    const { o, dropped } = setup()
    const made = o.saveProject({ name: 'Bot', summary: 'A bot', brief: '', links: [], namePublicly: false })
    if (!('id' in made)) throw new Error(made.problem)
    const many = Array.from({ length: PROJECT_LIMITS.shots + 2 }, (_, i) => shot(`shot-${i}`))
    expect(o.addProjectShots(made.id, many)).toBe(PROJECT_LIMITS.shots)
    expect(dropped).toHaveLength(2)
    o.captionProjectShot(made.id, 'shot-0', '  The   chat  ')
    expect(o.project(made.id)?.shots[0].caption).toBe('The chat')
    o.removeProjectShot(made.id, 'shot-0')
    expect(o.project(made.id)?.shots).toHaveLength(PROJECT_LIMITS.shots - 1)
    expect(dropped).toContain(`${made.id}/shot-0`)
  })

  it("hands projects to agents and puts an agent's chosen screenshot on its post", async () => {
    const { o, attached } = setup()
    const made = o.saveProject({ name: 'Bot', summary: 'A bot', brief: '', links: [], namePublicly: false })
    if (!('id' in made)) throw new Error(made.problem)
    o.addProjectShots(made.id, [shot('shot-aa')])
    o.createTask({ title: 'Post about Bot', brief: '', assignee: 'social', tags: [] })
    await new Promise((r) => setTimeout(r, 0))
    const approval = o.snapshot().approvals[0]
    expect(attached).toEqual([`${approval.id}|${made.id}|shot-aa`])
    expect(approval.media).toMatchObject({ kind: 'image', name: 'shot-aa.png' })
  })
})

describe('screenshot files', () => {
  const folder = () => mkdtempSync(join(tmpdir(), 'shots-'))

  it('keeps a copy of a real picture and refuses anything else', () => {
    const dir = folder()
    const src = folder()
    writeFileSync(join(src, 'chat.png'), PNG)
    writeFileSync(join(src, 'fake.png'), Buffer.from('not a picture at all'))
    writeFileSync(join(src, 'notes.txt'), 'hello')
    const kept = storeShot(dir, 'p1', join(src, 'chat.png'), 'shot-aa')
    expect(kept).toMatchObject({ id: 'shot-aa', name: 'chat.png', mime: 'image/png', caption: '' })
    expect(readdirSync(join(dir, 'p1'))).toEqual(['shot-aa'])
    expect(() => storeShot(dir, 'p1', join(src, 'fake.png'))).toThrow(/contents/)
    expect(() => storeShot(dir, 'p1', join(src, 'notes.txt'))).toThrow(/JPEG or PNG/)
    expect(() => shotPath(dir, '../x', 'shot-aa')).toThrow()
    expect(() => shotPath(dir, 'p1', '../../x')).toThrow()
  })

  it('copies a screenshot onto a post that can take it', () => {
    const dir = folder()
    const media = folder()
    const src = folder()
    writeFileSync(join(src, 'a.jpg'), JPEG)
    const kept = storeShot(dir, 'p1', join(src, 'a.jpg'), 'shot-aa')
    expect(attachShot(media, 'ap1', shotPath(dir, 'p1', kept.id), kept, 'linkedin')).toMatchObject({ kind: 'image', mime: 'image/jpeg', name: 'a.jpg' })
    expect(readdirSync(media)).toEqual(['ap1'])
    expect(attachShot(media, 'ap2', shotPath(dir, 'p1', kept.id), kept, 'instagram')).toBeNull()
    expect(attachShot(media, 'ap3', shotPath(dir, 'p1', 'shot-gone'), kept, 'linkedin')).toBeNull()
  })

  it('clears out files for projects and screenshots that are gone', () => {
    const dir = folder()
    for (const [p, s] of [['p1', 'shot-a'], ['p1', 'shot-b'], ['p2', 'shot-c']]) {
      mkdirSync(join(dir, p), { recursive: true })
      writeFileSync(join(dir, p, s), PNG)
    }
    pruneShots(dir, new Map([['p1', new Set(['shot-a'])]]))
    expect(readdirSync(dir)).toEqual(['p1'])
    expect(readdirSync(join(dir, 'p1'))).toEqual(['shot-a'])
    deleteProjectFiles(dir, 'p1')
    expect(readdirSync(dir)).toEqual([])
  })
})
