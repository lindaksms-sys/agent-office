# Connect a Facebook Page

Once a Facebook Page is connected, the Facebook posts you approve in Agent Office are published on that Page. Nothing is posted without your approval, one post at a time.

Agent Office is open source and has no company behind it holding a shared registration with Meta. So each person makes their own free Meta app, once. This is the longest of the account set-ups. Allow about twenty minutes. The keys and your sign-in are encrypted and kept on your computer only.

Apps can only post to Facebook **Pages**. Meta doesn't let any app post to a personal profile.

## What Agent Office can and can't do with your Facebook

It asks Facebook for three things:

- **Show a list of the Pages you manage.** So you can pick the one to post to.
- **Create posts on those Pages.** This is how approved posts go out. They're published as the Page, as plain text.
- **Read content posted on the Page.** Facebook requires this alongside posting. Agent Office doesn't use it for anything else.

You choose which Pages to share when you sign in. Agent Office can't post to your personal profile, to groups or to Messenger, and it can't read your messages. Only items an agent labels as a "Facebook post" are published. Messages, comments and group posts are always just copied for you to paste yourself.

## What you need first

- A Facebook Page that you're an admin of.
- To make your posts visible to everyone, Meta wants three things from every app before it can be published:
  - an **app icon**, a square picture between 512 and 1024 pixels wide
  - a **privacy policy web address**
  - a **data deletion web address**, a page that says how someone can ask for their data to be removed

  For an app that only you use, short pages on your own website are enough. You can do everything up to step 5 without them and try it out first.

## Steps

Meta rearranges these screens often. If a name below doesn't match what you see, look for the closest one.

### 1. Create a Meta app

1. Go to <https://developers.facebook.com/apps/> and sign in with the Facebook account that manages your Page. If it's your first time, Meta asks you to register as a developer, which is free.
2. Press **Create app**.
3. **App name:** Agent Office. Meta doesn't allow its own names, such as "Facebook" or "Insta", in app names. **Contact email:** your own address.
4. **Use case:** choose **Manage everything on your Page**.
5. **Business portfolio:** pick yours if your Page belongs to one. Otherwise choose not to connect one.
6. Finish creating the app.

### 2. Add the posting permissions

1. On the app's **Dashboard**, open **Use cases** and press **Customize** next to **Manage everything on your Page**.
2. In the list of permissions, press **Add** next to each of these:
   - `pages_manage_posts`
   - `pages_read_engagement`

`pages_show_list` is already there.

### 3. Copy your keys into Agent Office

1. In the menu on the left, open **App settings**, then **Basic**.
2. Copy the **App ID**.
3. Press **Show** next to **App secret** and copy it too.
4. In Agent Office, open **Settings**, find **Facebook Page** under **Connected accounts** and paste both.

### 4. Sign in, before you publish the app

1. Press **Sign in with Facebook**. Your browser opens Facebook's own page.
2. When Facebook asks which Pages you want Agent Office to have access to, tick your Page.
3. Agree to the rest. The browser says "Connected".
4. Go back to Agent Office, where your Page now shows as connected. If you shared more than one Page, pick which one to post to.

Do this while the Meta app is still unpublished (Meta calls this Development mode). Meta only sends people back to an app on their own computer in that mode. If Facebook shows "URL blocked", see [If sign-in is blocked](#if-sign-in-is-blocked) below.

If Agent Office says Facebook didn't share any Pages, press **Sign in with Facebook** again. The second time it also asks for access to your business portfolio, which is where Facebook keeps some Pages.

At this point you can try a post. **Only you can see it** until you've done step 5.

### 5. Publish the app so everyone can see your posts

1. In **App settings**, **Basic**, add the **App icon**, the **Privacy policy URL** and the **User data deletion** address, choose a **Category** and press **Save changes**.
2. Press **Publish** in the menu on the left, check the summary and press **Publish**.

You don't need App Review. That's only for apps used by people other than their owner.

Once the app is published, every post made through it becomes visible to everyone, including any you made while testing. Delete test posts on Facebook first if you don't want them seen.

## Posting

Ask Sol, the social media agent, for a Facebook post. When the draft lands in **Approvals**, the button reads **Approve and post to** your Page's name **on Facebook**. Pressing it publishes the post straight away, and the card then shows a link to see it.

Read the draft before you approve it. Once it's posted, editing or deleting it is done on Facebook itself.

Posts are text, on their own or with one picture. A web address in the text is posted as part of the text.

Sol designs a picture for each post, and it's posted with the words when you approve. On the post in Approvals you can click it to see it bigger, **Save a copy**, swap it with **Use my own** or **Remove** it.

To use a picture of your own, click **Use my own** (or **Attach a picture** when there's no picture yet) and pick a JPEG, PNG or GIF of up to 10 MB from your computer. Either way, the post's words become the picture's caption.

Videos aren't supported on Facebook yet, because Meta asks for a further permission (`publish_video`) that this sign-in doesn't request. Scheduling isn't supported either.

## If sign-in is blocked

Once your Meta app is published, Facebook stops sending people back to an app on their own computer, and the browser shows "URL blocked". Your existing connection carries on working. This only matters if you need to sign in again, for example after changing your Facebook password.

There are two ways round it:

- Switch the Meta app back to Development mode with the toggle at the top of its dashboard, sign in from Agent Office, then publish it again.
- Or make a sign-in on Meta's own site and paste it:
  1. Go to <https://developers.facebook.com/tools/explorer>.
  2. Under **Meta App**, choose your app.
  3. Under **User or Page**, choose **User Token**.
  4. Under **Permissions**, add `pages_show_list`, `pages_manage_posts` and `pages_read_engagement`. If your Page is in a business portfolio, add `business_management` too.
  5. Press **Generate Access Token**, tick your Page when Facebook asks and agree.
  6. Copy the long **Access Token** at the top.
  7. In Agent Office, on the Facebook Page card, press **Connect with an access token instead**, paste the App ID, the App secret and the token, and press **Connect with this token**.

## If something else goes wrong

- **"Facebook didn't recognise the App ID"** or **"the App secret":** copy both again from App settings, Basic.
- **"Facebook says this app isn't allowed to do that":** one of the two permissions in step 2 is missing, or the Page wasn't ticked when you signed in. Fix that and connect again.
- **"Facebook has signed Agent Office out":** this happens if you change your Facebook password or remove the app on Facebook. Connect again.
- **"Another program is using port 42814":** something else on your computer has taken that port. Close it, or restart your computer, and try again.
- **Other people can't see a post:** the Meta app isn't published yet. See step 5.

## Disconnecting

Press **Disconnect Facebook** in Settings. Agent Office forgets your keys and your sign-in at once. To also remove the permission on Facebook's side, go to Facebook's **Settings & privacy**, then **Settings**, then **Business integrations** (or **Apps and websites**), and remove Agent Office.
