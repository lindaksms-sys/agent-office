# Connect LinkedIn

Once LinkedIn is connected, the LinkedIn posts you approve in Agent Office are published on your own profile. Nothing is posted without your approval, one post at a time.

Agent Office is open source and has no company behind it holding a shared LinkedIn registration. So each person makes their own free LinkedIn keys, once. It takes about ten minutes. The keys and your sign-in are encrypted and kept on your computer only.

## What Agent Office can and can't do with your LinkedIn

It asks LinkedIn for two things:

- **Create posts on your behalf.** This is how approved posts go out. They're published on your own profile, visible to anyone, as plain text.
- **See your name and profile photo.** So the app can show which profile is connected.

It can't read your messages, your connections or your feed, and it never posts to a company Page. Only items an agent labels as a "LinkedIn post" for your own profile are published. A LinkedIn message, comment or Page post is always just copied for you to paste yourself.

## What you need first

LinkedIn only lets you create a developer app if it's linked to a **LinkedIn Page** (a company page). If your business already has one that you manage, use that. If not, create a free one at <https://www.linkedin.com/company/setup/new/> first. The Page is only there to satisfy LinkedIn's form. Agent Office never posts to it.

## Steps

LinkedIn rearranges these screens from time to time. If a name below doesn't match what you see, look for the closest one.

### 1. Create a LinkedIn app

1. Go to <https://www.linkedin.com/developers/apps/new> and sign in with the LinkedIn account you want to post from.
2. **App name:** Agent Office.
3. **LinkedIn Page:** start typing your Page's name and pick it.
4. **App logo:** upload any square image. LinkedIn won't let you skip it.
5. Tick the box to agree to the terms and press **Create app**.

### 2. Add the two products

1. Open the **Products** tab of your new app.
2. Next to **Share on LinkedIn**, press **Request access** and agree.
3. Next to **Sign In with LinkedIn using OpenID Connect**, press **Request access** and agree.

Both are added straight away. You don't need any of the other products.

### 3. Tell LinkedIn where to send you back

1. Open the **Auth** tab.
2. Under **OAuth 2.0 settings**, find **Authorized redirect URLs for your app** and press the pencil.
3. Press **Add redirect URL** and paste this exactly:

   ```
   http://localhost:42813/linkedin
   ```

4. Press **Update**.

This address is on your own computer. It's how LinkedIn hands you back to Agent Office after you sign in. The Settings panel in the app has a Copy button for it.

### 4. Copy your keys into Agent Office

1. Still on the **Auth** tab, copy the **Client ID**.
2. Press the eye next to **Primary Client Secret** and copy it too.
3. In Agent Office, open **Settings**, find **LinkedIn** under **Connected accounts** and paste both.
4. Press **Sign in with LinkedIn**. Your browser opens LinkedIn's own page. Sign in if asked, then press **Allow**.
5. The browser says "Connected". Go back to Agent Office, where LinkedIn now shows as connected with your name.

## Posting

Ask Sol, the social media agent, for a LinkedIn post. When the draft lands in **Approvals**, the button reads **Approve and post to LinkedIn as** followed by your name. Pressing it publishes the post straight away, and the card then shows a link to see it.

Read the draft before you approve it. Once it's posted, editing or deleting it is done on LinkedIn itself.

Posts are text of up to 3,000 characters, on their own or with one picture or one video.

Sol designs a picture for each post, and it's posted with the words when you approve. On the post in Approvals you can click the picture to see it bigger, **Save a copy**, swap it with **Use my own**, or **Remove** it to post the words alone. To get a different design, send Sol a follow-up on the task, for example "use my brand colours, dark green and cream" or "make the headline shorter". Sol draws a fresh picture and puts the post up for approval again. These are drawn graphics, not photos, so for a photo use your own.

![A LinkedIn post in Approvals with the picture Sol designed](designed-picture.png)

To use a file of your own, click **Use my own** (or **Attach a picture or video** when there's no picture yet) and pick it from your computer. Pictures can be JPEG, PNG or GIF up to 10 MB. Videos need to be MP4 up to 200 MB, and LinkedIn asks for them to be between 3 seconds and 30 minutes long. You'll see the picture, or the video's name, on the post, with **Change** and **Remove** next to it. A video takes LinkedIn a little while to process, so approving one can take up to a minute.

![A LinkedIn post in Approvals with a picture attached](post-media.png)

Links with preview cards, several pictures on one post and tagging people aren't supported yet.

## Signing in again every 60 days

LinkedIn signs apps like this out after about 60 days, and there's no way round that for a personal app. Settings shows the date your sign-in lasts until. When it runs out, press **Sign in again** on the LinkedIn card. You don't need to paste your keys again.

## If something goes wrong

- **"LinkedIn doesn't have this app's return address"** or a LinkedIn page saying the redirect doesn't match: check step 3. The address has to be exactly `http://localhost:42813/linkedin`, with no `https` and no slash on the end.
- **"LinkedIn refused"** or a LinkedIn page mentioning scope: one of the two products in step 2 is missing.
- **"LinkedIn didn't recognise the client ID or secret":** copy both again from the Auth tab. If you pressed "Generate a new Client Secret" at any point, the old one stopped working.
- **"Another program is using port 42813":** something else on your computer has taken that port. Close it, or restart your computer, and try again.
- **"LinkedIn won't post the same text twice in a row":** LinkedIn blocks identical posts. Ask Sol for a different version.

## Disconnecting

Press **Disconnect LinkedIn** in Settings. Agent Office forgets your keys and your sign-in at once. To also remove the permission on LinkedIn's side, go to LinkedIn's **Settings & Privacy**, then **Data privacy**, then **Permitted services**, and remove Agent Office.
