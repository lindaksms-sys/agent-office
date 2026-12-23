# Post while your computer is off

Once you've approved [a batch of posts](schedule-posts.md), each one goes out at its own time. Normally the app has to be open for that. Set up a sender and it doesn't.

The sender is a small program that Agent Office puts in **your own Cloudflare account**. Your approved posts wait there and it sends each one at its time. Nobody else runs it or can see into it, the makers of Agent Office included.

## What you need

A Cloudflare account. The [free plan](https://developers.cloudflare.com/workers/platform/pricing/) is enough: its daily limits are far above what a few posts a day use.

## Set it up

1. Sign in to Cloudflare, or make an account at [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) and confirm your email address.
2. In Agent Office open **Settings** and find **Post while this computer is off** at the end of the connected accounts. Click **the page for a new token**.
3. Everything on Cloudflare's page is filled in already. It asks to edit Workers scripts, which is what the sender is and to read your account settings, which is how the app finds your account. If you have more than one Cloudflare account, choose the one to use under **Account Resources**.
4. Press **Continue to summary**, then **Create Token**. Copy the token.
5. Paste it in Agent Office and press **Set up the sender**.

It can take a minute. The first sender in a new Cloudflare account can take a few minutes more before it answers.

The token is used once and isn't kept. You can delete it on Cloudflare's page of API tokens straight afterwards.

**For blog posts there's one more step.** Your website's sign-in can't be shared, so the sender needs one of its own. Disconnect your website in Settings and connect it again. Until you do, blog posts wait on your computer.

## What it holds

- The approved posts that are waiting, with their pictures and videos. The app takes each one off again once it has seen how it went.
- The sign-ins for the platforms those posts are for. They're encrypted with a key that only your copy of the app and your sender have. When no post for a platform is waiting any more, its sign-in is removed the next time the app is open.
- Its own sign-in to your website, if you've given it one, until you disconnect your website or switch the sender off.

It never gets your Anthropic key, your Gmail, your tasks, your leads or anything that you haven't approved.

## Things to know

- Keep the app open for a moment after you approve a batch. **Approvals** says when your sender has the posts.
- You can still change a post or press **Don't post** in the app until its time. The app gets the post back from the sender first, so that needs an internet connection.
- A picture or video over 25 MB is too big for the sender. That post waits on your computer, so the app has to be open for it. The batch says which ones.
- Emails and single posts aren't affected. They go out from the app when you press Approve.
- What went out while the app was closed shows up in Approvals the next time you open it.
- If the sender loses contact with a platform halfway through a post, it doesn't try again, because the post may have gone out. The app asks you to check.
- When a new version of the app has a newer sender, Settings says so and asks for a new token to update it. The posts it holds stay where they are.

## Switch it off

Press **Switch it off** in Settings. Everything it holds is deleted and the waiting posts come back to your computer. An empty sender is left in your Cloudflare account. To delete that too, open **Workers & Pages** on Cloudflare, choose `agent-office-sender` and delete it under its settings.

If you've already deleted it on Cloudflare, press **Switch it off** anyway, then choose to bring its posts back.
