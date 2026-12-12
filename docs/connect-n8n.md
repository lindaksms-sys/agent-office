# Connect your n8n

Once your n8n is connected, agents can read your workflows so they can write about what you've automated: a LinkedIn post about your WhatsApp booking assistant, a blog post about a client's automation, a case study for a proposal. It takes about two minutes and works with n8n Cloud and with an n8n you host yourself.

## What agents can and can't see

Agent Office only ever **reads** from n8n. It asks for two things, and nothing else:

- **The list of workflows**: each one's name, whether it's switched on, which apps and services it uses (WhatsApp, Google Sheets, an AI model and so on), the workflow's description and the text of its sticky notes. Nothing from inside a step's settings is passed on, and a note with anything that looks like a password or key in it is left out.
- **How many times a workflow ran**: how many runs worked, how many failed, how many worked in the last 30 days and when it last ran. Test runs from the editor aren't counted. n8n deletes old runs after a while, so agents are told to say "at least" or "so far".

It never asks n8n for:

- your saved logins (n8n calls them credentials),
- what a run carried, such as your customers' messages, names or phone numbers,
- anything that changes, starts or stops a workflow.

n8n's own API keys can't be limited to reading on most plans, so these limits are kept by Agent Office itself. The code is in `src/main/connections/n8n.ts`: it only makes two kinds of `GET` request.

## Steps

1. Open your n8n in the browser and sign in.
2. Go to **Settings**, then **n8n API**. If you can't see it, the API is switched off on your server. On a self-hosted n8n, check `N8N_PUBLIC_API_DISABLED` isn't set to `true`.
3. Press **Create an API key**. Name it **Agent Office**. Choose how long it lasts. If n8n asks which scopes it can use, `workflow:list`, `workflow:read` and `execution:list` are all it needs.
4. Copy the key. n8n only shows it once.
5. In Agent Office, open **Settings**, find **n8n** under **Connected accounts**, paste your n8n's web address (for example `https://n8n.example.com`) and the key, and press **Connect n8n**.

Agent Office checks the key straight away. The key is encrypted with your system keychain and stays on your computer.

## Using it

- Agents now look your workflows up when a task is about something you've automated, for example "Write a LinkedIn post about my WhatsApp booking automation".
- In the **Projects** tab, edit a project and tick the n8n workflows that make it up. An agent reading that project is pointed straight at them.

![Ticking n8n workflows on a project](n8n-project.png)

## If something goes wrong

- **"n8n didn't accept the API key"**: the key was mistyped, deleted or has run out. Make a new one and connect again.
- **"That address doesn't have n8n's API on it"**: check the address is the one you open n8n at, and that **n8n API** shows in its settings.
- **"Couldn't reach …"**: check your internet connection and that your n8n is running.

To stop sharing, press **Disconnect n8n** in Settings, and delete the key in n8n under **Settings**, **n8n API**.
