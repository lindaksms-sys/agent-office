# Connect your website's blog

Once your website is connected, the blog posts you approve in Agent Office are put on your site. Nothing goes on the site without your approval, one post at a time.

This is for websites built on [Lovable](https://lovable.dev) that keep their blog in Lovable Cloud and have an admin page you sign in to with an email and password. Nothing on your site has to change, and it takes about five minutes.

## What Agent Office can and can't do with your website

Agent Office signs in as your site's admin, the same way your site's own admin page does. So it can do what that admin can do, and it only ever uses that to add blog posts.

- A post always goes in as a **draft** first.
- If you pressed **Approve and publish**, Agent Office then asks your site's own publish step to make it live. If your site has rules for posts (a length, a required ending, which links are allowed and so on), that step applies them. A post it turns down stays in your site's admin as a draft, and Agent Office shows you the reasons.
- If you pressed **Approve and save as a draft**, it stops at the draft.

Agent Office never marks a post as published itself, so it can't get round your site's checks. It doesn't edit or delete posts, and it doesn't touch anything else on the site.

Only items an agent labels as a "Blog post" for your own website are sent. Outlines, ideas, comments and guest posts for other sites are just copied for you.

## What you need first

- Your site's project open in Lovable.
- The email and password you use for your site's admin page. That account has to be an admin on the site.

## Steps

### 1. Find your site's backend address and key

1. Open your site's project in Lovable.
2. Switch to the code view and open the file called `.env` at the top of the file list.
3. Find these two lines:
   - `VITE_SUPABASE_URL="https://…supabase.co"` This is the **backend address**.
   - `VITE_SUPABASE_PUBLISHABLE_KEY="…"` This is the **publishable key**. It's a long line of letters and numbers.

Neither is a secret. Your site sends both to every visitor's browser. They only say where the site's backend is.

### 2. Sign in from Agent Office

1. In Agent Office, open **Settings** and find **Website blog** under **Connected accounts**.
2. Fill in the five boxes:
   - **Website address**: where people read your site, for example `https://www.example.com`.
   - **Backend address** and **Publishable key**: the two values from step 1, without the quote marks.
   - **Admin email** and **Admin password**: what you type on your site's admin page.
3. Press **Sign in to my website**.

The card changes to **Connected to** your site's address.

Your password goes straight from your computer to your own site's backend to sign in. Agent Office doesn't save it. What it keeps, encrypted with your system keychain, is the sign-in your site hands back.

### 3. Tell the agents your house rules

If your site only accepts posts of a certain shape, write the rules in the **House rules for blog posts** box on the card, one per line, and press **Save house rules**. For example:

```
700 to 1,300 words, with at least two ## headings.
End with this exact sentence: Book a free call at https://example.com/book
No other links. No hashtags. No emoji.
Only use numbers I gave you in the brief.
```

Agents are given these rules whenever they write, so posts arrive in a shape your site will publish. Leave the box empty if your site takes any post.

## Publishing a post

1. Give Mia a task, for example "Write a blog post about how we set up the booking bot", and put the facts you want used in the brief.
2. When she's done, open **Approvals**. The card shows the post and, underneath, the title, the address it'll get and how it'll look in search results.
3. Press **Approve and publish on** your site, or **Approve and save as a draft**.

Then one of three things shows on the card:

- **Published on** your site, with **See the post**.
- **Saved as a draft on** your site, with what your site wants changed. Open your site's admin, fix it there and publish it.
- **Not sent**, with the reason and a **Try again** button.

What you wrote in the task's brief and follow-ups goes along with the post as its notes. If your site checks a post's figures against what you supplied, that's what it checks them against. Nothing the agent wrote is added to the notes.

On a Lovable site that builds its pages ahead of time, a new post can be read straight away but search engines only get it after you press **Publish**, then **Update** in Lovable.

## If something goes wrong

- **"Your site didn't accept that email and password"**: use the ones for your site's admin page, not your Lovable account.
- **"The backend didn't accept that publishable key"**: copy the whole value from `.env` again, without the quote marks.
- **"This sign-in isn't an admin on your site"**: the account signed in but your site won't let it add posts. Sign in with your admin account.
- **"Your site's backend has no blog_posts table"**: the site's blog isn't kept in a way Agent Office can write to. See the next section.
- **"Your site already has a post or draft at /blog/…"**: another post has the same address. Ask the agent for a different title, or remove the old draft in your site's admin.
- **"Your website sign-in has ended"**: this happens if you change your password or sign out everywhere. Press **Disconnect website**, then connect it again.

To disconnect, press **Disconnect website**. That signs Agent Office out of your site and forgets the sign-in. You stay signed in everywhere else.

## What the site needs, for whoever built it

Agent Office talks to the site's Supabase backend directly:

- It signs in with the email and password through Supabase Auth and renews that sign-in as needed.
- It adds a row to a table called `blog_posts` with the columns `slug`, `title`, `seo_title`, `description`, `body_md` (Markdown), `notes` and `status` set to `draft`. The table's row level security has to let the signed-in admin add rows. Title is at most 70 characters, SEO title 60, description 155 and slug 60, in lower case with hyphens.
- To publish, it calls an edge function named `blog-publish-draft` with `{ id, title, seo_title, description, slug, body_md }` and the admin's sign-in. The function should check the caller is an admin, apply whatever rules the site has and set the row to `published`. Answering `422` with `{ "error": "…", "issues": ["…"] }` keeps the post as a draft and shows the issues to the user. If the site has no such function, posts are always left as drafts.
- Posts are expected to be readable at `/blog/` followed by the slug.
