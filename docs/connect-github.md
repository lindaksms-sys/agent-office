# Connect your GitHub

Once your GitHub is connected, agents can read the repos you choose, private ones too, so they can write accurately about what you've built: a LinkedIn post about a new feature, a blog post about how a project works, a case study for a proposal. It takes about three minutes.

## What agents can and can't see

Agent Office only ever **reads** from GitHub, and only the repos you pick when you make the token. When a task needs it, an agent can read:

- **The list of your shared repos**: each one's name, whether it's private, its main language and description.
- **One repo**: its description, README, list of files and the first line of its latest 10 commit messages, with their dates.
- **One file**, when the README isn't enough. Files up to 200 KB, text only.

It never:

- sends who made a commit or their email address,
- opens files where keys and settings are kept, such as `.env`, `.pem` files or SSH keys,
- passes on anything that looks like a key or token (those are replaced by `[hidden]`),
- changes anything on GitHub: no commits, issues, comments or pull requests.

**Private code stays private.** Agents are told to describe what a private repo does in their own words, and never to quote its code, file names or commit messages in anything that goes out. Like every post, anything they write still waits in Approvals for you.

The code is in `src/main/connections/github.ts`: it only makes `GET` requests. On top of that, the token itself is read-only, so GitHub would refuse anything else.

## Steps

1. On GitHub, click your profile picture (top right), then **Settings**.
2. In the left sidebar, click **Developer settings** (at the bottom), then **Personal access tokens**, then **Fine-grained tokens**.
3. Click **Generate new token**.
4. **Token name**: Agent Office. **Expiration**: choose how long it lasts (a year is fine; you'll make a new one when it runs out).
5. **Resource owner**: your own account (or an organisation, if the repos are there).
6. **Repository access**: choose **Only select repositories** and pick the repos agents may read.
7. **Permissions**: under **Repository permissions**, set **Contents** to **Read-only**. **Metadata** is set to Read-only by itself. Leave everything else as **No access**.
8. Click **Generate token** and copy it. It starts with `github_pat_` and GitHub only shows it once.
9. In Agent Office, open **Settings**, find **GitHub** under **Connected accounts**, paste the token and press **Connect GitHub**.

Agent Office checks the token straight away. It's encrypted with your system keychain and stays on your computer. Classic tokens (starting `ghp_`) are refused, because they can't be limited to reading.

Every fine-grained token can also read public repos on GitHub, but agents only look at your own.

## Using it

- Agents now look your repos up when a task is about something you've built, for example "Write a LinkedIn post about the new reminders in my booking bot".
- In the **Projects** tab, edit a project and tick the GitHub repos with its code. An agent reading that project is pointed straight at them.
- To share another repo later, edit the token on GitHub (same page, click its name) and add the repo. No need to connect again.

## If something goes wrong

- **"GitHub didn't accept the token"**: it was mistyped, deleted or has run out. Make a new one and connect again.
- **"The GitHub token isn't allowed to read that"**: the repo isn't one you picked for the token, or **Contents** isn't set to **Read-only**. Edit the token on GitHub.
- **A repo is missing from the list**: add it to the token on GitHub, then reopen the project.

To stop sharing, press **Disconnect GitHub** in Settings, and delete the token on GitHub under **Fine-grained tokens**.
