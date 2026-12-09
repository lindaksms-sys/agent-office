# Agent Office

An open-source desktop app for Windows and Mac where a team of AI agents works in a 3D office with glass walls, cubicles and a meeting room. Give them tasks on the board and watch them walk to their desks, research, write and report back. When there's nothing to do, they head to the break room for a coffee.

Every agent runs on [Claude](https://www.anthropic.com/claude) using your own Anthropic API key. Nothing gets posted, sent or published without your OK.

![Agent Office](docs/screenshot.png)

![Agents leaving their cubicles for the break room](docs/closeup.png)

![An agent typing at their desk, seen up close](docs/typing.png)

![Agents walking through the break room's sliding doors](docs/doors.png)

![The task board on the meeting room screen](docs/meeting-room-board.png)

## What it does

- **A live 3D office.** Agents sit in their cubicles when they're working and relax in the glass-walled break room when they're not. They only ever come and go through doors: each cubicle has a glass gate that swings open for its owner and the break room has sliding doors that open as anyone walks up.
- **See them typing.** Click an agent and press **Zoom in** (or scroll to zoom) to watch over their shoulder: hands on the keyboard, keys lighting up and text filling the screen while they write. The camera follows the agent you've picked, and **Whole office** takes you back out.
- **Click any agent** to see what they're doing right now: their current task, live output as it's written, and a log of what they've done.
- **Task board.** Add a task, give it a brief and either assign it to someone or leave it for autopilot.
- **Meeting room board.** The big screen in the meeting room shows the same task board, live. Press **Meeting room board** or click the screen to walk the camera over to it.
- **Follow-ups.** When an agent has finished, reply to their work from their panel or from the task card: ask for changes, more detail or a next step. It goes back to the same agent, who sees the brief, what they wrote and every earlier follow-up.
- **Autopilot.** Turn it on and free agents pick up unassigned tasks that match their skills (based on tags).
- **Approvals.** If an agent drafts something meant for the outside world (a post, an email, a message), it lands in Approvals first. Nothing goes out until you say yes.

## Meet the team (v1)

| Agent | Role | What they're good at | Tags for autopilot |
| --- | --- | --- | --- |
| Rae | Research | Finds current facts with web search and cites every source | `research`, `market`, `competitors` |
| Rex | Idea Roaster | Stress-tests ideas honestly before anyone agrees, with a verdict and a cheap test | `idea`, `roast`, `review` |
| Ivy | ICP Profile Drafter | Drafts 2 or 3 ideal customer profiles with pains, triggers and qualifying questions | `icp`, `customer`, `persona` |
| Pip | Personal Assistant | Drafts emails, plans your week and turns messy to-dos into next steps | `admin`, `email`, `plan`, `assistant` |

More are on the way: marketing, social media, outreach, lead generation and lead qualifying.

## Getting started

You'll need [Node.js](https://nodejs.org) 22 or later and an Anthropic API key from [console.anthropic.com](https://console.anthropic.com).

```bash
git clone https://github.com/lindaksms-sys/agent-office.git
cd agent-office
npm install
npm run dev
```

The first time it opens, paste your API key. It's encrypted with your system keychain (Keychain on macOS, DPAPI on Windows) and stored only on your computer. You can also set `ANTHROPIC_API_KEY` in your environment instead.

### If it says "Electron uninstall"

That means Electron's program file didn't download during `npm install`. Run this, then `npm run dev` again:

```bash
node node_modules/electron/install.js
```

### Build an installer

```bash
npm run dist:mac   # .dmg and .zip
npm run dist:win   # .exe installer
```

Pushing a tag like `v0.1.0` also builds both installers on GitHub Actions. The builds aren't code signed yet, so macOS and Windows will show a warning the first time you open them.

## How it works

```
src/
  shared/agents.ts      the agent roster: names, roles, prompts, tools, autopilot tags
  shared/types.ts       types shared by every part of the app
  main/orchestrator.ts  task board, approvals and who's doing what
  main/runner.ts        talks to Claude (streaming, web search, approval requests)
  main/store.ts         saves tasks locally and keeps your key encrypted
  main/demo.ts          canned stand-in for Claude, used by demo mode
  renderer/             the React app and the 3D office (React Three Fiber)
  renderer/src/scene/layout.ts  the floor plan: walls, doors, seats and walking routes
```

- Calls to Claude happen in Electron's main process, so your API key never reaches the window's web page.
- Agents use **Claude Opus 5.5** by default at medium effort. You can switch to Sonnet 5.5 or Haiku 5.5 and change the effort in Settings.
- Research, Idea Roaster and ICP Drafter can use Claude's built-in web search. Web search is billed by Anthropic per search on top of tokens.
- Agents can't send anything themselves. When they want to, they call a `request_approval` tool and the item waits in Approvals. In this first version, approving copies the text to your clipboard so you can paste it where it needs to go. Direct posting will come with the social media and outreach agents and will still wait for your OK.
- If a request is declined by Claude's safety checks, the API retries it on a suitable fallback model automatically.

## Adding an agent

Adding a new agent is one entry in [`src/shared/agents.ts`](src/shared/agents.ts):

```ts
{
  id: 'outreach',
  name: 'Otto',
  role: 'Outreach',
  tagline: 'Writes personal first-touch messages',
  colour: '#f5c451',
  desk: 4,              // there are two spare cubicles ready
  webSearch: true,
  autopilotTags: ['outreach', 'prospect'],
  systemPrompt: `${HOUSE_RULES}\n\nYou're Otto, the Outreach agent...`
}
```

They'll get a cubicle, a spot in the break room, a place in the roster and access to the task board automatically.

## Development

```bash
npm run typecheck
npm test
npm run build
```

### Demo mode

To work on the 3D scene without an API key or any cost, start the app with `AGENT_OFFICE_DEMO=1`. Agents then walk, type and raise approvals using canned text instead of calling Claude. The output isn't real work.

```bash
AGENT_OFFICE_DEMO=1 npm run dev                 # macOS and Linux
$env:AGENT_OFFICE_DEMO=1; npm run dev           # Windows PowerShell
```

### Changing the office

The floor plan lives in `src/renderer/src/scene/layout.ts`. Walls, doors, seats and walking routes all come from there, and `tests/layout.test.ts` checks that no route passes through a wall, a partition or the coffee table, that every gap in a wall has a door and that every agent uses the break room door and their own cubicle gate.

## Contributing

Issues and pull requests are welcome. Please keep user-facing text in British English.

## Licence

[MIT](LICENSE)
