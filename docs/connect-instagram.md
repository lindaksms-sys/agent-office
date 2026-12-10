# Connect Instagram

Once Instagram is connected, the Instagram posts you approve in Agent Office are published on your account, each with a picture you give it. Nothing is posted without your approval, one post at a time.

Instagram is reached through your Facebook Page and the same Meta app. So do [Connect a Facebook Page](connect-facebook.md) first. After that, Instagram takes about ten minutes.

## What Agent Office can and can't do with your Instagram

It asks for four things:

- **Show a list of the Pages you manage** and **read content posted on the Page.** This is how it finds the Instagram account linked to your Page.
- **See your Instagram account's name and posts.** So the app can show which account is connected.
- **Publish posts to your Instagram account.** This is how approved posts go out.

It can't read or send Instagram messages. Only items an agent labels as an "Instagram post" are published, and only when you've given a picture. Stories, reels, messages and comments are always just copied for you to post yourself.

## What you need first

- An Instagram **business or creator** account. Personal accounts can't be posted to by any app. Switching is free: in the Instagram app, open **Settings**, then **Account type and tools**, then **Switch to professional account**.
- That Instagram account **linked to your Facebook Page**. On Facebook, open your Page, then **Settings**, then **Linked accounts**, then **Instagram**, and connect it.
- The Meta app you made for your Facebook Page.

## Steps

Meta rearranges these screens often. If a name below doesn't match what you see, look for the closest one.

### 1. Add Instagram to your Meta app

1. Go to <https://developers.facebook.com/apps/> and open your app.
2. On the **Dashboard**, under **Use cases**, press **Add use cases** and add **Manage messaging & content on Instagram**.
3. If Meta asks how people will sign in, choose the option that uses **Facebook Login**.
4. Press **Customize** next to the new use case and make sure these two permissions are added:
   - `instagram_basic`
   - `instagram_content_publish`

### 2. Sign in from Agent Office

1. In Agent Office, open **Settings** and find **Instagram** under **Connected accounts**.
2. If your Facebook Page is already connected, press **Sign in with the same Meta app as your Page**. Otherwise paste the App ID and App secret and press the sign-in button.
3. Facebook asks which Instagram accounts and which Pages to share. Tick your Instagram account and the Page it's linked to.
4. The browser says "Connected". Go back to Agent Office, where Instagram now shows as connected with your account's name.

As with the Facebook Page, signing in from your computer only works while the Meta app is in Development mode. If your app is already published and Facebook shows "URL blocked", either switch the app back to Development for a moment, or use an access token as described in [the Facebook guide](connect-facebook.md#if-sign-in-is-blocked), adding `instagram_basic` and `instagram_content_publish` to the list of permissions.

### 3. Publish the Meta app, if you haven't yet

Until the Meta app is published, only you can see what it posts. See step 5 of [the Facebook guide](connect-facebook.md#5-publish-the-app-so-everyone-can-see-your-posts).

## Posting

Ask Sol, the social media agent, for an Instagram post. Sol writes the caption and designs a picture for it. Instagram can't take that picture straight from your computer, so click **Save a copy** on the post (it's saved as a JPEG, which is what Instagram wants), put the saved picture somewhere public (see below) and use its link. When the draft lands in **Approvals**:

1. Paste the web address of the picture into **Picture to post with it**.
2. Press **Approve and post to** your account's name **on Instagram**.

If you'd rather post it yourself from your phone, press **Approve and copy** and the caption is copied for you.

### About the picture

Instagram fetches the picture itself, so it has to be online already, at an address anyone can open without signing in.

- It has to be a **JPEG**. Instagram doesn't accept PNG or other kinds from apps.
- Its shape has to be between 4:5 (tall) and 1.91:1 (wide). A square is always fine.
- The address has to open the picture itself, not a page that shows it. In most browsers you can right-click a picture and choose **Copy image address**.
- Good places to keep pictures: your own website, or any storage that gives a public link straight to the file. Links from a private Google Drive or Dropbox folder usually open a page, not the picture, so they don't work.

Only post pictures you have the right to use.

### Limits

Captions can be up to 2,200 characters with up to 30 hashtags. One picture per post for now: no carousels, videos, reels or stories.

## If something goes wrong

- **"None of the Pages Facebook shared has an Instagram account linked to it":** the Instagram account isn't a business or creator account, isn't linked to the Page, or wasn't ticked when you signed in. Check the three things under "What you need first" and connect again.
- **"Instagram couldn't use that picture"** or **"The media could not be fetched":** check the picture against the list above. You can paste a different address and press **Try again**.
- **"Instagram says this app isn't allowed to do that":** one of the two permissions in step 1 is missing. Add it and connect again.
- **"Lost contact with Instagram while posting":** look at your Instagram first. If the post is there, leave it. If it isn't, press **Try again**.
- **Other people can't see a post:** the Meta app isn't published yet.

## Disconnecting

Press **Disconnect Instagram** in Settings. Agent Office forgets the sign-in at once. To also remove the permission on Meta's side, go to Facebook's **Settings & privacy**, then **Settings**, then **Business integrations**, and remove Agent Office. That disconnects your Facebook Page from Agent Office too.
