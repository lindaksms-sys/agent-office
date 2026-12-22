# Connect Threads

Once Threads is connected, the Threads posts you approve in Agent Office are published on your own profile. You can approve posts one at a time, or a whole batch with set times in one go.

You connect with an **access token** you make on your own free Meta app. Allow about ten minutes, once.

## What Agent Office can and can't do with your Threads

It uses two permissions:

- **`threads_basic`**: see which profile is connected.
- **`threads_content_publish`**: publish the posts you approve.

It can't read or send messages, and replies are always just copied for you to post yourself.

## Steps

Meta rearranges these screens often. If a name below doesn't match what you see, look for the closest one.

### 1. Make a Meta app for Threads

1. Go to <https://developers.facebook.com/apps/> and press **Create app**.
2. Choose the use case **Access the Threads API** and finish creating the app. A separate app from the one for your Facebook Page is simplest.
3. Press **Customize** next to the use case and add the permission `threads_content_publish`. `threads_basic` is there already.

### 2. Add your profile as a tester

1. In the app, open **App roles**, then **Roles**, press **Add People** and choose **Threads Tester**. Type your Threads username.
2. In Threads, open **Settings**, then **Account**, then **Website permissions**, and accept the invitation.

### 3. Make the access token

1. Back in the app, open **Use cases**, **Customize**, then **Settings**, and scroll to the **User Token Generator**.
2. Press **Generate Access Token** next to your profile, sign in to Threads and allow it.
3. Copy the whole token.

### 4. Connect

In Agent Office, open **Settings**, find **Threads** under **Connected accounts**, paste the token and press **Connect Threads**.

The sign-in lasts 60 days and renews itself while you use the app. If the app stays closed for longer than that, make a new token and connect again. Meta says a private Threads profile also has to give permission again every 90 days.

## A batch of posts

Give Sol, the social media agent, a list of posts with dates and times, or ask for a run of new ones. For posts you've already written in a spreadsheet, save it as a CSV, share its folder ([how to](share-folders.md)) and tell Sol which file to use. Agents read the first 40,000 characters of a file, so split a longer one.

The batch lands in **Approvals** as one item:

1. Read through the posts. Each shows when it goes out, its words and any topic, poll or picture link. Check them against your own list. You can **Edit** the words or **Leave out** a post.
2. Press **Approve**, once, for all of them.

Approved posts then wait under **approved and waiting to go out**, and each goes out by itself at its time. Until then you can still change its words or press **Don't post**.

Things to know:

- **Agent Office has to be open** at the time of each post, on a computer that's awake and online. Times are your computer's clock times.
- A post that can't go out on time is sent up to an hour late. After that it's held under **Didn't go out**, where you can post it with **Try again now** or **Leave it out**.
- A post whose time passes before you approve the batch isn't sent.
- Posts only go to the profile that was connected when you approved them.

## What a post can have

- Up to 500 characters. An emoji counts as several. Up to 5 different links.
- One topic of up to 50 characters, with no full stops or ampersands.
- A poll with 2 to 4 answers of up to 25 characters each, or a picture, but not both.
- A picture has to be online already, as a JPEG or PNG under 8 MB, at an https address that opens the picture itself. Threads fetches it from there when the post goes out, so keep it online until then.

Topics and polls only come with a batch, which can be a single post. Videos and carousels aren't supported.

## If something goes wrong

- **"Threads didn't accept that access token":** make a new one and copy all of it.
- **Your profile isn't in the User Token Generator:** the tester invitation hasn't been accepted yet. See step 2.
- **"Threads couldn't use the picture":** open its address in a private browser window. If you don't see just the picture, Threads can't either.
- **"Lost contact with Threads while posting":** look at your profile first. If the post is there, press **Leave it out**. If it isn't, press **Try again now**.

## Disconnecting

Press **Disconnect Threads** in Settings and Agent Office forgets the sign-in at once. Posts still waiting to go out won't be posted. To cancel the permission on Threads too, remove the app under **Settings**, **Account**, **Website permissions**.
