# Privacy

Agent Office is a desktop app you run yourself. It has no servers of its own, no accounts and no sign-up. The people who make it never receive anything from your copy: no usage statistics, no crash reports, no tracking.

This page says what the app keeps, where, and what it sends to the services you choose to connect.

## What stays on your computer

Everything the app keeps is in its own data folder on your computer (Settings, **Your data**, **Open the folder**):

- Your tasks, the agents' work, approvals, leads, memory notes, routines and settings, in `office.json`, with an earlier copy in `office.backup.json`.
- Your Anthropic API key and the keys and sign-ins for accounts you connect, each encrypted with your operating system's keychain. They only open on your computer, for your user. The one exception is a sender you choose to set up, described below.
- A copy of any picture or video you attach to a post, until the post has gone out or been turned down.

Deleting that folder removes all of it.

## What leaves your computer

Only what's needed to do the work you ask for, and only to the services below. You are the customer of each of them, under your own account and their terms.

**Anthropic (Claude).** Every task is sent to Claude using your own API key: the task's title and brief, your follow-ups, your memory notes, your projects (briefs, links and screenshot descriptions, never the screenshots), your blog rules, and your leads list for the agents that work with leads. Agents that search the web do so through Anthropic. If you choose **On Anthropic's cloud** in Settings, the work also runs on Anthropic's servers, and Anthropic keeps each task's session in your account until you delete it in the Anthropic Console. Routines on the cloud keep a schedule and an agent in your Anthropic account, and your time zone's name is sent with the schedule.

**Accounts you connect.** Nothing is sent to these until you press Approve on a specific item, or on a batch of posts that then go out at the times shown on them:

- Gmail: the email you approved, to the people it's addressed to.
- LinkedIn, your Facebook Page, Instagram, Threads: the post you approved and any picture or video on it. For Instagram and Threads, Meta fetches the picture from its link. While Threads is connected, the app also contacts it now and then to renew the sign-in.
- Your website: the blog post you approved.

Signing in to Gmail, LinkedIn and Meta happens in your own browser, with keys you registered yourself. For Threads you paste an access token you made on your own Meta app. For your website you type your site's admin email and password into the app. It sends them to your own site to sign in and doesn't keep the password.

**Your Cloudflare account, if you set up a sender.** The sender is a small program in your own Cloudflare account that sends approved batch posts while your computer is off. The app gives it those posts, their pictures and videos, the title and notes of a blog post's task and the sign-ins for the platforms they're for. The sign-ins are encrypted with a key that only your app and your sender have. Once a post is out the app removes it from there the next time it's open and a platform's sign-in goes too once no post needs it. The sender's own sign-in to your website stays until you disconnect your website. The sender only contacts the platforms above. The Cloudflare token you paste to set it up is used once and isn't kept. The makers of Agent Office have no access to any of it.

**Your n8n, if you connect it.** The app reads your n8n with the API key you give it, only when an agent looks something up: the list of workflows (names, the apps they use, their descriptions and sticky notes) and how many times a workflow ran. That goes to Claude with the task. It never reads your saved logins in n8n or what a run carried, such as your customers' messages, and it never changes anything in n8n.

**Folders you share.** If you share folders in Settings, an agent can list the documents in them and read one when a task needs it. What it reads goes to Claude with the task. Nothing outside those folders is read, files where keys are kept are never opened, and nothing in the folders is ever changed. The list of shared folders is kept in your office file on this computer.

**Your GitHub, if you connect it.** The app reads the repos you chose when you made the token, only when an agent looks something up: the list of those repos, a repo's description, README, list of files and the first line of its latest commit messages, and a single file when a task needs it. That goes to Claude with the task. It never sends who made a commit or their email, never opens files where keys are kept (such as `.env`), hides anything that looks like a key or token, and never changes anything on GitHub. Agents are told never to quote a private repo's code in anything that goes out.

**GitHub.** An installed copy asks GitHub which version of Agent Office is the newest, so it can tell you when there's an update. On Windows it then downloads the new installer from GitHub. The question is the same for everyone and carries nothing about you or your office. Like any web request, GitHub sees the internet address it came from. You can switch this off in Settings, under **About**.

That's the whole list. The app makes no other connections.

## Other people's information

The lead generation agent collects details that businesses have published about themselves, and the outreach agent drafts emails to them. That information is about other people. You decide what's kept and who's contacted, and you're responsible for following the rules where you and they are, such as GDPR and PECR in the UK and EU and CAN-SPAM in the US.

## Removing your data

- From your computer: delete tasks, leads and notes in the app, or delete the data folder.
- From Anthropic: delete sessions, agents and schedules named "Agent Office" in the Anthropic Console. Deleting a routine in the app removes its schedule there too.
- From your sender on Cloudflare: press **Switch it off** in Settings, which deletes everything it holds, then delete the empty `agent-office-sender` Worker in Cloudflare.
- From connected accounts: press **Disconnect** in Settings, and remove the app from that service's own list of connected apps.

## Changes

This page changes when the app does. Its history is in this repository.

Questions and corrections are welcome as an issue on the repository.
