# Agent Office

An open-source desktop app for Windows and Mac where a team of AI agents works in a 3D office with glass walls, cubicles and a meeting room. Give them tasks on the board and watch them walk to their desks, research, write and report back. When there's nothing to do, they head to the break room for a coffee.

Every agent runs on [Claude](https://www.anthropic.com/claude) using your own Anthropic API key. Nothing gets posted, sent or published without your OK. The app has no servers of its own and collects nothing about you: see [Privacy](PRIVACY.md).

![Agent Office](docs/screenshot.png)

![Agents leaving their cubicles for the break room](docs/closeup.png)

![An agent typing at their desk, seen up close](docs/typing.png)

![Agents walking through the break room's sliding doors](docs/doors.png)

![The task board on the meeting room screen](docs/meeting-room-board.png)

![Agents waiting in the meeting room for the user's OK](docs/meeting-room-waiting.png)

## What it does

- **A live 3D office.** Agents sit in their cubicles when they're working and relax in the glass-walled break room when they're not. They only ever come and go through doors: each cubicle has a glass gate that swings open for its owner and the break room has sliding doors that open as anyone walks up.
- **See them typing.** Click an agent and press **Zoom in** (or scroll to zoom) to watch over their shoulder: hands on the keyboard, keys lighting up and text filling the screen while they write. The camera follows the agent you've picked, and **Whole office** takes you back out.
- **Click any agent** to see what they're doing right now: their current task, live output as it's written, and a log of what they've done.
- **Task board.** Add a task, give it a brief and either assign it to someone or leave it for autopilot. **Stop** on a task that's under way stops the work and keeps what's been written so far. **Clear finished** takes done tasks off the board.
- **Meeting room board.** The big screen in the meeting room shows the same task board, live. Press **Meeting room board** or click the screen to walk the camera over to it.
- **Waiting for your OK.** An agent with something in Approvals goes to the meeting room and takes a chair at the table. While you haven't decided, they get restless: every so often they get up, pace the passage outside and come back in. Approve it or turn it down and they head off for a coffee. Clicking the meeting table opens Approvals.
- **Follow-ups.** When an agent has finished, reply to their work from their panel or from the task card: ask for changes, more detail or a next step. It goes back to the same agent, who sees the brief, what they wrote and every earlier follow-up.
- **Autopilot.** Turn it on and free agents pick up unassigned tasks that match their skills (based on tags). While it's off, an unassigned task says "Waiting: Autopilot is off" on the board, with a button to give it to the agent whose skills fit or to switch Autopilot on.
- **Leads.** The lead generation agent fills a list of potential customers that you can review, export and hand to the outreach agent.
- **Approvals.** If an agent drafts something meant for the outside world (a post, an email, a message), it lands in Approvals first. Nothing goes out until you say yes. You can edit the words first (an email's subject line and a blog post's title included), undo your changes to get the agent's version back, or fix the words after a send fails and try again. If you follow up on the task, the agent works from your version, and once you approve it the agent may suggest a Memory note on what you changed, which you keep or not as usual.
- **Send from your own Gmail.** Connect Gmail with your own free Google keys and approved emails are sent from your account. [How to connect Gmail](docs/connect-gmail.md).
- **Post to your own LinkedIn.** Connect LinkedIn with your own free LinkedIn keys and approved posts are published on your profile. [How to connect LinkedIn](docs/connect-linkedin.md).
- **Post to your Facebook Page.** Connect a Page with your own free Meta app and approved posts are published on it. [How to connect a Facebook Page](docs/connect-facebook.md).
- **Keep working with your computer off (beta).** In Settings, choose **On Anthropic's cloud** and your agents do their research and writing on Anthropic's servers, so a task carries on after you close the app or shut the lid. What they finish is waiting for you the next time you open it. Nothing is ever sent from there: posts and emails still only go out from this app, after your OK. [More below](#working-with-your-computer-off).
- **Routines.** Give the team a task to start by itself, again and again: every day, every weekday or once a week, at a time you choose. With the team on Anthropic's cloud a routine starts on time even when your computer is off. [More below](#routines).
- **Your team remembers.** Tell the team something once in the **Memory** tab, such as what your business does, your brand colours or a rule like "never use hashtags", and every agent reads it before each task. Agents also pick things up when you correct them or say "always", "never" or "from now on" in a brief or a follow-up. Those wait for your OK before they're used, unless you choose to have them kept straight away.
- **Posts come with a picture.** Sol designs a graphic for each LinkedIn, Facebook and Instagram post: a headline card with simple shapes, drawn by the agent itself, so there's no image service to pay for and no extra key. You see it on the approval, can click it to look closer, save a copy, swap it for your own or take it off. It's a drawing, not a photo.
- **Put a picture or video on a post.** Before you approve a LinkedIn or Facebook Page post you can attach a picture from your computer (JPEG, PNG or GIF, up to 10 MB), and on LinkedIn an MP4 video of up to 200 MB. It's published with the post.
- **Post to your Instagram.** Connect a business or creator account through the same Meta app, give each approved post a picture and it's published. [How to connect Instagram](docs/connect-instagram.md).
- **Approve a whole batch of posts at once.** Give Sol or Mia a list of posts with dates and times, for one platform or a mix of LinkedIn, Facebook, Instagram, Threads and your blog. You approve the batch once and each post goes out by itself at its time while the app is open. [How to schedule a batch](docs/schedule-posts.md).
- **Post with your computer off.** Set up a small sender in your own free Cloudflare account and the posts of an approved batch go out from there on time. [How to set it up](docs/post-while-off.md).
- **Post to Threads.** Connect your profile and approved posts are published on it, with a topic, a poll or a picture that's already online. [How to connect Threads](docs/connect-threads.md).

![A batch of posts for several platforms waiting for one OK](docs/batch.png)

- **Publish to your website's blog.** Connect a website built on Lovable and an approved blog post is put on it, through your site's own publish step so your site's rules still apply, or as a draft. [How to connect your website](docs/connect-website.md).

## Meet the team

| Agent | Role | What they're good at | Tags for autopilot |
| --- | --- | --- | --- |
| Rae | Research | Finds current facts with web search and cites every source | `research`, `market`, `competitors` |
| Rex | Idea Roaster | Stress-tests ideas honestly before anyone agrees, with a verdict and a cheap test | `idea`, `roast`, `review` |
| Ivy | ICP Profile Drafter | Drafts 2 or 3 ideal customer profiles with pains, triggers and qualifying questions | `icp`, `customer`, `persona` |
| Pip | Personal Assistant | Drafts emails, plans your week and turns messy to-dos into next steps | `admin`, `email`, `plan`, `assistant` |
| Mia | Marketing | Plans campaigns and content calendars, writes blog posts and schedules batches of posts | `marketing`, `campaign`, `content`, `blog` |
| Sol | Social Media | Writes posts for LinkedIn, Facebook Pages, Instagram and Threads, each in its own style, designs pictures and schedules batches of posts | `social`, `linkedin`, `facebook`, `instagram`, `threads`, `post` |
| Ola | Outreach | Writes short, personal first emails to the people on your leads list | `outreach`, `cold-email`, `follow-up` |
| Leo | Lead Generation | Finds real businesses that match your ideal customer and adds them to your leads list | `leads`, `lead`, `prospect`, `prospecting` |

Lead qualifying is on the way.

### Leads

Give Leo a task that says who your ideal customer is (or ask Ivy to draft the profile first) and he searches public pages for businesses that fit. Each one lands in the **Leads** tab with why it fits, where he found it and any contact details published for business use. He never guesses an email address and doesn't copy data from LinkedIn or other sites that forbid it.

![The Leads tab](docs/leads.png)

From the Leads tab you can mark a lead as contacted, replied or not a fit, save the list as a spreadsheet, and ask Ola to write a first email to every new lead. Her emails wait in Approvals like everything else.

You're responsible for how you contact people. Check the rules on unsolicited business email where you and your leads are, such as GDPR and PECR in the UK and EU and CAN-SPAM in the US.

### Memory

Open the **Memory** tab to see everything your team knows, add a note yourself or forget one. A note can be for the whole team or for one agent. When an agent picks something up from a brief or a follow-up, it shows under "Waiting for your OK" and isn't used until you keep it.

![The Memory tab with a note waiting for an OK](docs/memory.png)

### Projects

Open the **Projects** tab to tell your team about things you've built, so they can post and write about them accurately. Each project has a name, one line on what it is, a brief in your own words, links (a demo, a video, a case study) and up to 10 screenshots with a line on what each shows.

- Every agent sees the list of project names. When a task mentions a project by name, the agent gets its whole brief, links and screenshot descriptions. If it isn't named, the agent can ask to read it. On Anthropic's cloud, agents get every project in full up front, so they don't have to wait for the app.
- Agents can't see the screenshots themselves, only what you write about them. An agent can put one on a LinkedIn or Facebook post, and it waits in Approvals like any other post, where you can swap or remove it.
- Each project has an **OK to name the businesses and people in public posts** box. Left unticked, agents describe them by what they do, like "a hair salon", in anything that goes out.

- If your n8n is connected (Settings, Connected accounts), you can tick the n8n workflows that make up a project. Agents can then read which apps each one uses and how many times it has run. They only ever read from n8n: never your saved logins, never what a run carried and never anything that changes a workflow. See [Connect your n8n](docs/connect-n8n.md).
- If your GitHub is connected, you can tick the repos with a project's code. Agents can read their README, list of files and recent changes to write accurately about what you've built. The token is read-only and limited to repos you choose, and agents never quote a private repo's code in anything that goes out. See [Connect your GitHub](docs/connect-github.md).
- Share folders from your computer in Settings (proposals, case studies, notes) and tick them onto a project. Agents can read text, Markdown, CSV, PDF and Word documents in them, and never change anything. See [Share folders with your agents](docs/share-folders.md).

![The Projects tab with a project open](docs/projects.png)

### Working with your computer off

By default your team works on your computer, so it only works while the app is open. Under **Settings**, **Where your team works**, you can move it to **Anthropic's cloud** instead. This is in beta.

![The setting for where your team works](docs/cloud-settings.png)

What changes when you do:

- A task you start keeps going after you close the app or switch your computer off. The agent thinks, searches the web and writes on Anthropic's servers, using your own API key.
- The agent waits for the app at the point where it needs something that lives on your computer: putting a post or email into Approvals, adding to Leads or saving a note to Memory. Agents are told to leave those to the end, so most of the work is done by then. Open the app and it picks the work up where it stood and finishes the last step.
- A task that's running there shows **on Anthropic's cloud** on the task board.
- Nothing is sent, posted or published from Anthropic's cloud. Your Gmail, LinkedIn and other sign-ins stay on your computer. Sending still only happens when you press Approve in the app.
- Deleting a task stops its work on the cloud too.

What it costs: the usual Claude usage and web searches, plus a charge from Anthropic for each hour an agent is actively working there (8 US cents an hour when this was written, so check [Anthropic's pricing](https://claude.com/pricing)). **The most one task can spend** is a hard stop on a single task, $5 unless you change it. A task that reaches it stops and tells you.

Things to know:

- The first task sets up one "environment" and one agent per team member in your Anthropic account, named "Agent Office". You can see them in the Anthropic Console.
- Anthropic says hosted agents are switched on for every API account. If your key isn't allowed to use them, the task says so and you can switch back to **On this computer**.
- Anthropic keeps each task's session (the brief, your memory notes, the leads list for the agents that use it and what the agent wrote) in your account until you delete it. You can see and delete sessions in the Anthropic Console.
- On the cloud, the web search limit in Settings is something the agent is told to keep to. The spending cap is what stops a task.
- Starting a task by hand still needs the app open. For work that starts by itself, see [Routines](#routines).

### Routines

A routine is a task your team starts by itself at set times: "every weekday at 08:00, Leo finds five new leads", "every Monday at 09:00, Sol writes this week's LinkedIn post". Add one in the **Routines** tab with a name, a brief, who does it, how often and at what time. Each time it runs it shows up on the task board as its own task, named after the day. Anything meant to go out waits in Approvals as always.

![The Routines tab with a routine running on Anthropic's cloud](docs/routines.png)

Where a routine runs follows **Where your team works** in Settings:

- **On this computer.** Routines start while the app is open. One whose time passed while the app was closed starts once when you next open it, however many times it missed.
- **On Anthropic's cloud.** The app gives the schedule to Anthropic, which starts the work on time whether or not your computer is on. The agent does its research and writing there. The next time you open the app, each run is brought onto the task board and its last step is finished: leads are added, posts go into Approvals. The times are your computer's clock times, so "08:00" means 08:00 where you are.

**Run now** starts a routine's task straight away. **Pause** stops it until you start it again. Times missed while paused aren't made up. **Delete** removes it and stops its schedule on Anthropic's side.

Things to know:

- A routine on the cloud spends from your API key by itself. Each run is held to **The most one task can spend** in Settings, $5 unless you change it. A daily routine that reaches its cap every day would cost that much a day, so start with one or two and look at what they cost in the Anthropic Console.
- Routines on the cloud keep going while the app is closed. That's the point of them. It also means closing or uninstalling the app doesn't stop them. To stop one, pause or delete it in the app. Removing your API key in Settings pauses them all first. The key isn't removed if they can't be reached.
- Each routine has a schedule and an agent of its own in your Anthropic account, named "Agent Office routine: " and its name. They're kept in step with the routine, your memory notes and your settings while the app is open.
- A run that Anthropic couldn't start shows the reason on the routine.
- The office keeps up to 20 routines.

### Record a video

**Record** (next to the team along the top of the office) films the app at work for social media. You don't need to film anything: the app records its own window, so nothing else on your screen is ever in the video and Windows and Mac don't ask for screen recording permission.

![Picking the shape of the video](docs/record-shapes.png)

1. Pick the shape: **Tall** (9:16) for TikTok, Reels and Stories, **Square** for LinkedIn and Instagram feeds, or **Wide** (16:9) for LinkedIn, YouTube and your website. The tall video puts the office on top and the side panel underneath.
2. Use the app as normal while it records: start tasks, open Approvals, click agents. A red bar across the top shows the time. The bar isn't in the video.
3. Short labels go on the video by themselves, taken from what the team is really doing: "Rae is searching the web", "Sol has a LinkedIn post ready for your OK", "Leo found 3 new leads". The app's name and the time of day sit at the top.
4. Press **Stop**, pick music and **Make my videos**. You can have the full-length video, a sped-up version of 30, 45 or 60 seconds, or both. The sped-up one shows the whole recording, with each label kept up long enough to read.

![A frame of a tall sped-up video, with labels](docs/record-tall.png) ![Picking music and versions](docs/record-music.png)

The videos are MP4 files (H.264 and AAC), which LinkedIn and TikTok take as they are. They're saved in your Videos folder, under **Agent Office**.

Music: the app comes with four tracks (Bright Start, Lo-fi Desk, Deep Focus and Momentum) made for it, given away under [CC0](resources/music/LICENCE.md), so they're free to use anywhere, including on paid posts, with no credit needed. You can also pick a music file of your own, or have none.

Things to know:

- Keep the app open on screen while it records. Behind other windows is fine, minimised isn't.
- What's in the side panel is what you see, so scroll it to the part you want shown.
- A long recording takes a while to turn into a video. The sped-up version takes about a minute or two on most computers.

## Install

Download the installer for your computer from the [Releases page](https://github.com/lindaksms-sys/agent-office/releases):

| Your computer | File to download |
| --- | --- |
| Windows 10 or 11 | `Agent-Office-Setup-` and the version number, ending `.exe` |
| Mac with Apple silicon (M1 or later) | ending `-mac-arm64.dmg` |
| Mac with an Intel chip | ending `-mac-x64.dmg` |

The installers aren't signed with a paid developer certificate yet, so Windows and macOS ask you to confirm the first time:

- **Windows.** Open the `.exe`. If a blue box says "Windows protected your PC", choose **More info**, then **Run anyway**.
- **Mac.** Open the `.dmg` and drag Agent Office into Applications, then open it. macOS will say it can't check the app. Open **System Settings**, **Privacy & Security**, scroll down to the line about Agent Office and choose **Open Anyway**. You only do this once.

The first time it opens, paste your Anthropic API key from [console.anthropic.com](https://console.anthropic.com). On Windows, from version 0.1.2 on, newer versions download by themselves and go in when you restart or close the app. On a Mac, download the newer installer and run it over the top. Your office is kept either way.

## Run it from the source code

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

Pushing a tag like `v0.1.0` (the same number as `version` in `package.json`) builds the installers on GitHub Actions and, once all of them have been built and opened, puts them on one draft release. Nothing is public until you publish that draft from the repository's Releases page. If a build doesn't finish, start it again from the **Actions** tab: choose **Release**, **Run workflow** and type the tag. An earlier draft for the same tag is replaced, and a release that's already published is never changed.

Every build made on GitHub is also tried out there: the Windows installer is run and the installed app opened, each Mac disk image is mounted on a Mac of its own kind (Apple silicon, Intel) and the app opened from it, and the build fails if the app doesn't start. The same happens on any pull request that touches how the app is built (the **Installers** workflow), without publishing anything, and those installers are kept with the run for two weeks.

The Mac build carries an ad-hoc signature, which is what lets it open at all on Apple silicon. It isn't a Developer ID signature and the app isn't notarised, and the Windows installer isn't signed, which is why both systems ask for confirmation.

### Where your office is kept

Tasks, approvals, leads, memory notes, routines and settings are saved in one file called `office.json` in the app's data folder (`%APPDATA%\agent-office` on Windows, `~/Library/Application Support/agent-office` on macOS). The app also keeps `office.backup.json` beside it: the office as it stood when you last opened the app, refreshed every ten minutes while it's open.

If `office.json` ever can't be read, for example after a power cut in the middle of a save, the app doesn't write over it. It moves it aside as `office.damaged-` and the date, opens from the earlier copy and tells you what happened. Only one copy of the app runs at a time: opening it again brings the first window to the front.

**Settings**, **Your data** has **Save a copy**, which saves the office (not your API key or sign-ins) wherever you choose, and **Open the folder**.

### New versions

An installed copy asks GitHub which version is the newest and shows a line at the top when there's one to get. On Windows it then downloads the new version in the background and the line becomes **Restart to update**; if you don't, it goes in the next time you close the app. On a Mac it can't update itself until the app is signed with an Apple developer certificate, so the line opens the download page instead. Only published releases are offered, never drafts. You can switch the check off in **Settings**, **About**. A copy run from the source code doesn't check, because its updates come from the repository.

## How it works

```
src/
  shared/agents.ts      the agent roster: names, roles, prompts, tools, autopilot tags
  shared/types.ts       types shared by every part of the app
  main/orchestrator.ts  task board, approvals and who's doing what
  main/connections/     sign-in to outside accounts and sending what you approve
  main/runner.ts        talks to Claude (streaming, web search, approval requests)
  main/cloud.ts         runs a task on Anthropic's cloud instead and picks it back up after a restart
  main/agent-tools.ts   the agents' own tools, shared by both ways of running
  main/routines.ts      keeps routines' schedules on Anthropic's cloud in step and brings their runs in
  shared/routines.ts    how often a routine runs and when it's next due
  main/store.ts         saves tasks locally and keeps your key encrypted
  main/demo.ts          canned stand-in for Claude, used by demo mode
  main/recorder.ts      keeps a video recording on disk and makes the MP4s with ffmpeg
  shared/recording.ts   video shapes and layouts, the labels and the ffmpeg settings
  renderer/src/recorder.ts  films the window, lays it out and puts the labels on
  renderer/             the React app and the 3D office (React Three Fiber)
  renderer/src/scene/layout.ts  the floor plan: walls, doors, seats and walking routes
```

- Calls to Claude happen in Electron's main process, so your API key never reaches the window's web page.
- Agents use **Claude Opus 5.5** by default at medium effort. You can switch to Sonnet 5.5 or Haiku 5.5 and change the effort in Settings.
- Every agent except the Personal Assistant can use Claude's built-in web search. Web search is billed by Anthropic per search on top of tokens.
- Agents can't send anything themselves. When they want to, they call a `request_approval` tool and the item waits in Approvals. Approving an email sends it through Gmail, approving a LinkedIn, Facebook, Instagram or Threads post publishes it on your profile, Page or account, and approving a blog post puts it on your website, when those accounts are connected. Anything else is copied to your clipboard so you can paste it where it needs to go. Sending is only ever started by your own click on Approve. For a batch of posts that one click covers every post in it, and the app sends each at the time you saw on it. The code that sends lives in `src/main/connections/`. If you set up the sender, approved batch posts are handed to a Cloudflare Worker in your own account (`src/sender/`) which uses that same code. A post is only ever in one place's hands: the app writes down that it's handing one over before it does and doesn't send it itself unless the sender has given it back. Memory notes are plain sentences kept in the app's own data file on your computer and sent to Claude with each task. A note an agent wants to keep is held for your OK by default, and agents are told never to save anything they read on a web page, so a page can't plant a standing instruction. Anything that looks like a password, key or card number is refused. A picture an agent designs arrives as a drawing (SVG). It's checked before it's kept: anything that isn't a plain drawing, such as scripts, links or files from outside, is turned away, and it's only ever shown as an image. A picture or video you attach to a post is copied into the app's own data folder, sent only with that post and deleted once the post is out or turned down. Project briefs and links are kept in the same data file as Memory and sent to Claude with tasks. Project screenshots are copied into the app's own data folder and never sent to Claude: agents only read the line you write about each, and a screenshot only leaves your computer when you approve a post that carries it.
- Connected accounts use the standard browser sign-in for desktop apps (OAuth on a local port, with PKCE where the service supports it). Keys and sign-ins are encrypted with the operating system's keychain and never reach the app's window. Gmail is asked only for permission to send and to see your address. LinkedIn is asked only for permission to post and to see your name. Facebook is asked only for the Pages you choose to share and permission to post to them, and Instagram for permission to publish to the account linked to your Page. The website connection signs in as your site's own admin with your email and password, keeps the sign-in but never the password, and only adds blog posts as drafts for your site's own publish step to accept or turn down.
- With **On Anthropic's cloud** chosen, each task runs as a session on [Claude Managed Agents](https://platform.claude.com/docs/en/managed-agents/overview) under your own key. The session gets web search (for the agents that have it) and the same `request_approval`, leads and memory tools as on your computer. Those tools are answered by this app, not by the cloud, so the session waits for the app to carry them out and nothing that touches your accounts or your lists happens anywhere else. The cloud container's own tools for running commands and reading or writing files are switched off on every session. The app also refuses any request to use one. Your account sign-ins are never sent there. The app keeps the session's id with the task, so after a restart it reads back what happened and carries on without doing anything twice.
- A routine on the cloud is a [scheduled deployment](https://platform.claude.com/docs/en/managed-agents/scheduled-deployments) plus an agent that carries the same prompt and tools a task gets, with the spending cap copied onto every run. Its runs are ordinary cloud sessions, so the same rules hold: only web search is switched on. Approvals, leads and memory are answered by the app when it next opens. Your time zone's name is sent with the schedule so the times mean what you expect.
- Recording uses Electron's own window capture: when the page asks to share a screen, the app hands it its own window and nothing else, so there's no screen recording permission and no way to film other apps. Videos are made by [ffmpeg](https://ffmpeg.org), which comes with the app through [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static). ffmpeg is a separate program under the GPL; its licence and source details are in `node_modules/ffmpeg-static/` and in the installed app's resources. Nothing about a recording leaves your computer.
- If a request is declined by Claude's safety checks, the API retries it on a suitable fallback model automatically.

## Adding an agent

Adding a new agent is one entry in [`src/shared/agents.ts`](src/shared/agents.ts):

```ts
{
  id: 'qualifier',
  name: 'Quin',
  role: 'Lead Qualifying',
  tagline: 'Scores leads against your ideal customer',
  colour: '#f5c451',
  desk: 8,              // the next free desk number
  webSearch: true,
  leads: 'read',        // optional: 'read' to see the leads list, 'write' to add to it too
  autopilotTags: ['qualify', 'score'],
  systemPrompt: `${HOUSE_RULES}\n\nYou're Quin, the Lead Qualifying agent...`
}
```

They'll get a place in the roster and access to the task board automatically. All eight cubicles and break room seats are taken, so a ninth agent also needs a desk in `DESKS` and a seat in `LOUNGE_SPOTS` in [`layout.ts`](src/renderer/src/scene/layout.ts). The tests tell you if either is missing.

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
