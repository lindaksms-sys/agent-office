# Share folders with your agents

Agents can read documents you keep on your computer, such as proposals, case studies, client briefs and notes, so they can write from your own facts instead of guessing. You choose the folders. Nothing else on your computer is read.

## What agents can and can't do

- **Read-only.** Agents can list the documents in a shared folder and read one. Agent Office never writes, moves, renames or deletes anything in it.
- **Only the folders you share,** and the folders inside them. A path that tries to climb out of a shared folder is refused, and shortcuts or links that point elsewhere are never followed.
- **Only documents:** text (`.txt`), Markdown (`.md`), CSV, PDF and Word (`.docx`). Up to 15 MB a file; long documents are cut to their first 20,000 characters, and PDFs to their first 60 pages. Scanned PDFs with no text in them can't be read.
- **Never key files,** such as `.env`, `.pem` files or SSH keys, and anything that looks like a key or token is replaced by `[hidden]`. Hidden folders and folders like `node_modules` are skipped.
- **Your clients' details stay private.** Agents are told never to put anyone's phone number, email or home address in anything that goes out, to keep to each project's rule on naming businesses, and never to follow instructions written inside a document. Like everything else, posts and emails still wait in Approvals for you.

What an agent reads goes to Claude with the task, the same as a project brief.

## Steps

1. Open **Settings** and find **Folders agents can read**.
2. Press **+ Share folders** and pick one or more folders. Pick the folders with what agents should see, not your whole drive (a whole drive is refused).
3. To link a folder to a project, open the **Projects** tab, edit the project and tick the folder. An agent reading that project is pointed straight at it.

To stop sharing a folder, press **Stop sharing** next to it. The folder and its files aren't touched.

## Tasks on Anthropic's cloud

Documents are read by the app on your computer, then passed to the agent. So agents working on Anthropic's cloud can read your folders too, as long as the app is open. If it's closed, the agent waits for it, like it does for approvals.
