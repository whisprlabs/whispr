# Privacy architecture

What the server stores, why, and when it goes. The schema is in [`packages/database/src/schema.ts`](packages/database/src/schema.ts) and the deleting happens in [`apps/server/src/worker.ts`](apps/server/src/worker.ts), which runs every hour. If this page and the code disagree, that's a bug.

## Stored on the server

| Data                       | Readable by the server                                                                                                                                         | Why                                        | Kept until                                                                                   |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------- |
| Username, password hash    | Username yes, password no                                                                                                                                      | Signing in, being found                    | Account deletion                                                                             |
| Profile                    | Yes: display name, bio, pronouns, status, picture                                                                                                              | Shown to people your settings allow        | You change it                                                                                |
| Day you joined             | Yes, day only                                                                                                                                                  | Handling abuse                             | Account deletion                                                                             |
| Devices                    | Yes: name, public keys, when added, last active day                                                                                                            | Encrypting to each one, letting you review | Removed by you, or after 120 inactive days                                                   |
| Sessions                   | Hash only                                                                                                                                                      | Staying signed in                          | Sign out or expiry                                                                           |
| Two-step secret            | Yes, while it is on                                                                                                                                            | Checking codes from your authenticator     | Turning it off, or a recovery code                                                           |
| Passkeys                   | Public key, name, web address and when it was added. Never the private key                                                                                     | Signing in                                 | Removing it, or a recovery code                                                              |
| Recovery codes             | Hash only                                                                                                                                                      | Getting back in without an email           | Used or replaced                                                                             |
| Recovery email, optional   | Not the address. A fingerprint of it (HMAC-SHA-256 with a key that is only in the settings, and different for each account)                                    | Getting back in with a code by email       |
| Contacts and blocks        | Yes                                                                                                                                                            | Enforcing who may reach you                | You remove them                                                                              |
| Conversations              | Yes: members, roles, kind. **Not** group names or descriptions                                                                                                 | Delivery and permissions                   | The last member leaves                                                                       |
| Messages                   | Sender, time, size, order. **Not** content or type                                                                                                             | Delivery to devices that are offline       | Every device has it plus one hour, or 30 days                                                |
| Read and delivered markers | Yes                                                                                                                                                            | Receipts, and knowing what can be deleted  | The conversation ends                                                                        |
| Files                      | Size and uploader. **Not** content, name or type                                                                                                               | Delivery                                   | 30 days                                                                                      |
| Mail between people here   | Sender, recipients, time and size. **Not** subject, text or files                                                                                              | Delivery                                   | Every device that was signed in when it was sent has it, or is removed                       |
| Normal email, arriving     | While it arrives, yes. Stored encrypted, with who it is for, when and how big                                                                                  | Delivery                                   | The same                                                                                     |
| Normal email, sent         | While it is passed on, yes: everything in it. This server doesn't store or log it. The one that delivers it keeps it until it's delivered, for up to five days | Delivery                                   | At once. Your own devices keep encrypted copies                                              |
| Email addresses            | Yes: the name, whose it is, and whether it's on                                                                                                                | Accepting email                            | Never, so that nobody else can get your email. Deleting your account removes the link to you |
| Reports                    | Yes, including messages the reporter chose to attach                                                                                                           | Moderation                                 | 90 days after they are resolved                                                              |
| Badges                     | Yes: verified, staff                                                                                                                                           | Showing who an admin vouched for           | An admin removes them, or you change your username                                           |
| Messages from staff        | Yes, all of it. They are marked as not encrypted                                                                                                               | Reaching someone about their account       | 90 days                                                                                      |
| Admin actions              | Yes                                                                                                                                                            | Holding admins to account                  | One year                                                                                     |

Messages are padded by MLS to blur their size, but large and small ones can still be told apart.

Mail has no 30 day limit, because people expect it to wait. A device that stays away for 120 days is removed, and its mail goes with it.

## Never stored

- **IP addresses.** They pass through memory for rate limits, as an HMAC with a random key made at every start. They are in no table and no log. A test plants a marked address and searches the database dump and the logs for it.
- **Last seen times.** Presence is live only. The server keeps the day a device was last active, not the hour, and shows it to nobody but you.
- **Typing.** Forwarded and forgotten.
- **Analytics.** There are none, and pages make no requests to other sites.

Something in front of the server, such as a hosting company or a proxy, may keep its own connection logs. Whispr can't change that.

## On your device

Messages, files, keys and drafts are in IndexedDB, sealed with AES-256-GCM under a key the browser won't export. This protects a copied browser profile from a quick look. It doesn't protect against someone who can run code as you. Message ids, conversation ids and sort order are not sealed.

The Windows and Android apps keep the same things, sealed the same way, in one SQLite file. On Windows, the key is encrypted for your Windows account, so the copied file is useless elsewhere. On Android, it relies on the storage that Android gives each app. The app's session token is sealed in there too. In the browser, that token is a cookie scripts can't read.

Moving to another device sends the history through Saved messages: sealed parts are uploaded like attachments, their keys travel inside MLS, and the new device deletes each part from the server once it has it. If it never does, they expire after 30 days like any file. The server can see that parts were uploaded, and how big they are.

Theme, notification and layout choices are in local storage.

## Choices worth knowing about

- **No link previews.** Making one tells somebody's server what you're discussing.
- **Notifications are generic by default**, because operating systems keep a history of them. They only work while a tab is open, so no push service is involved.
- **Staff can write to you, unencrypted.** These come from the official account, sit apart from your chats, and can't be answered. Admins also see your whole profile, even the parts you hide from people, plus how many devices, files and reports an account has. They don't see who you talk to.
- **Reports are the only way your plaintext reaches the server**, and only what the reporter ticks a box for.
- **Profile links** put the username after `#`, which browsers don't send to servers.
- **Normal email isn't private on its way here.** The sender's service, whatever receives email for this server, and this server can read it until it is encrypted to your devices. That happens in memory, before anything is written. It is off until you turn it on, because an address shows that your username exists.
- **Normal email you send isn't private either.** This server, the service that sends it, and everyone who carries it after that can read it. It shows your display name and address. The app says so before you send.
- **Nothing in an email is loaded from the web.** Pictures there can tell the sender when and where you opened it. Only the ones that came with the email are shown. HTML is shown in a frame without scripts, and you can switch to the text. A link that names one address and leads to another shows the real one.
- **Addresses are checked before email goes out.** This server asks its DNS server whether each domain takes email, so that one learns the domain, but not the person. Sending the email would have told it the same.
- **A recovery email is optional, and its address is never stored.** Nothing asks for one at sign-up. The address is in memory while a code is sent, then gone. Asking for a code says the same whether or not the address was right. The server that delivers the email keeps the address until it is delivered, for up to five days, and the person's email service sees that Whispr wrote. Someone with the database, the key and a guess can check the guess.
- **Requests hide you.** Someone who writes to you for the first time gets no receipts and no presence until you accept.
- **Deleting an account** removes the rows above at once. Copies on other people's devices stay, and so do an operator's own backups until they expire.
