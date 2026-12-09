# Connect Gmail

Once Gmail is connected, the emails you approve in Agent Office are sent from your own Gmail account. Nothing is sent without your approval, one email at a time.

Agent Office is open source and has no company behind it holding a shared Google registration. So each person makes their own free Google keys, once. It takes about ten minutes. The keys and your sign-in are encrypted and kept on your computer only.

## What Agent Office can and can't do with your Gmail

It asks Google for two things:

- **Send email on your behalf.** This is how approved emails go out.
- **See your email address.** So the app can show which account is connected.

It can't read, search, change or delete anything in your mailbox. Sent emails appear in your Gmail Sent folder like any other.

## Steps

Google rearranges these screens from time to time. If a name below doesn't match what you see, look for the closest one.

### 1. Create a Google Cloud project

1. Go to <https://console.cloud.google.com/projectcreate> and sign in with the Google account you want to send from.
2. Name the project, for example "Agent Office", and press **Create**.
3. Make sure the new project is the one selected in the bar at the top of the page.

There's nothing to pay for. You don't need to add a billing account.

### 2. Turn on the Gmail API

1. Go to <https://console.cloud.google.com/apis/library/gmail.googleapis.com>.
2. Press **Enable**.

### 3. Set up the sign-in screen

1. Go to <https://console.cloud.google.com/auth/overview> (Google Auth Platform) and press **Get started**.
2. **App name:** Agent Office. **User support email:** your own address.
3. **Audience:** choose **External**.
4. **Contact information:** your own address. Agree to the policy and press **Create**.
5. Open **Audience** in the menu on the left and press **Publish app**, then confirm.

Step 5 matters. While the app is in "Testing", Google signs you out every seven days and you'd have to connect again each week. Publishing doesn't make anything public: nobody else can use your keys unless you give them out.

### 4. Create the keys

1. Open **Clients** in the menu on the left and press **Create client**.
2. **Application type:** choose **Desktop app**. Any name will do.
3. Leave **Use this client for an AI-powered agent** unticked. Google means that for apps where the AI itself acts on your account. Here the agents only write the draft, and the email is sent by your own click on Approve.
4. Press **Create**. Google shows a **Client ID** and a **Client secret**. Copy both now, because the secret may not be shown again.

### 5. Sign in from Agent Office

1. In Agent Office, open **Settings** and find **Connected accounts**.
2. Paste the Client ID and the Client secret, then press **Sign in with Google**. Your browser opens.
3. Choose your account. Google warns that it "hasn't verified this app". That's expected, because the app is your own, made with your own keys. Press **Advanced**, then **Go to Agent Office (unsafe)**.
4. Tick **Send email on your behalf** if it's shown as a tick box, and press **Continue**.
5. The browser says "Connected". Go back to Agent Office, where Gmail now shows as connected with your address.

## Sending

Ask Ola (Outreach) or Pip (Personal Assistant) for an email. It appears in **Approvals** with the recipient, the subject and the full text. The button reads **Approve and send from** followed by your address. Press it and the email goes out straight away. If it can't be sent, the card says why and offers **Try again** and **Copy instead**.

When an email goes to someone on your leads list, that lead is marked as contacted.

Emails are sent as plain text, one recipient each, with no attachments.

## Good to know

- **You're responsible for what you send.** Unsolicited business email has rules, such as GDPR and PECR in the UK and EU and CAN-SPAM in the US. Gmail also limits how many emails an account can send in a day and may suspend accounts that send bulk unwanted mail.
- **Disconnecting.** Settings, then **Disconnect Gmail**. This deletes the saved sign-in from your computer and tells Google to cancel it. You can also remove access at <https://myaccount.google.com/connections>.
- **Where the sign-in is kept.** In a file called `connections.bin` in the app's data folder, encrypted with Keychain on macOS and DPAPI on Windows. On Linux it's only properly protected if a keyring such as GNOME Keyring or KWallet is running.
- **"Google has signed this app out."** Connect again. If it happens every week, the app is still in "Testing": see step 3.5 above.
