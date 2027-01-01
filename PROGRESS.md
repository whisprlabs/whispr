# Progress

Last updated 1 January 2027. **Whispr is experimental. No independent security review has happened.**

## Working

| Area          | What                                                                                                                                                                          |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts      | Username and password, passkeys in browsers, two-step codes, eight recovery codes, password change, deletion                                                                  |
| Devices       | Up to 10, approved by comparing a code, revocable, takeover when the others are lost                                                                                          |
| Messages      | Direct and group (100 people), replies, reactions, mentions, edits, deletion, forwarding, pins, formatting, drafts, receipts, typing, disappearing messages                   |
| Files         | Encrypted images, video, audio and files to 25 MB, voice messages, shared media list                                                                                          |
| Mail          | Subjects, threads, files, search, a draft, read state across devices. For verified accounts. Optional address for normal email, in and out. Can have a web address of its own |
| Groups        | Roles, announce only, names and descriptions the server can't read                                                                                                            |
| Trust         | Key pinning, key change notices, safety numbers                                                                                                                               |
| Safety        | Message requests, blocking, reports with chosen messages, badges, admin page with an account panel, one-way staff messages and an audit log                                   |
| On the device | Sealed storage, search, saved messages, archive, encrypted backups, offline outbox                                                                                            |
| Interface     | Dark, black and light themes, accents, fonts, emoji styles, phone layout, keyboard use, screen reader labels                                                                  |
| Apps          | Windows and Android apps with their own message store and update notice. The Windows one stays in the tray. History moves from a browser in one step                          |
| Operations    | Docker Compose, health checks, hourly cleanup, optional Redis                                                                                                                 |

## Not built

Nothing in the app pretends these exist.

| Feature                                                                  | What's in the way                                                                     |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Voice and video calls, screen sharing                                    | WebRTC and key export from MLS, plus a TURN server to run                             |
| Public channels and discovery                                            | Needs separate, unencrypted storage and moderation                                    |
| Apps for iPhone, Mac and Linux                                           | The code should mostly carry over. Needs those systems to build and test on           |
| Formatted email, mail folders, forwarding, several drafts, a spam folder | Not started                                                                           |
| Passkeys in the apps                                                     | They belong to a web address, which the apps don't have. Password and code work there |
| Notifications while the app is closed                                    | Web Push goes through Google, Apple or Mozilla, so it needs careful design            |
| QR device linking, group invite links, join approval                     | Not started. Devices link with a comparison code, and admins add people directly      |
| Recovery by email                                                        | Left out for now. It would tie accounts to an address                                 |
| S3 storage                                                               | Interface is there, only the disk version is written                                  |
| Resumable uploads                                                        | A failed upload starts over                                                           |
| Encrypted backups on the server                                          | Backups are files you keep yourself                                                   |
| Stickers, GIFs, scheduled messages, custom folders, banners              | Not started                                                                           |
| Several accounts at once, more languages                                 | Not started                                                                           |
| Appeals, feature flags, incident tools                                   | Not started                                                                           |
| Link previews                                                            | Left out on purpose. See [PRIVACY_ARCHITECTURE.md](PRIVACY_ARCHITECTURE.md)           |

## Known limits

- `ts-mls`, the MLS library, has not been audited either.
- First contact is trust on first use. A server could lie about a key until people compare safety numbers.
- Nobody is told when an email they sent outside bounces later on.
- Copies of outgoing email can't be opened by apps up to 0.3.0. They need an update.
- The protection against sending an email twice, and the daily limit, count per process.
- Mail keys don't change over time. See [THREAT_MODEL.md](THREAT_MODEL.md).
- All mail text is kept in memory while the app is open, which will get slow for someone with many thousands.
- One tab at a time per browser.
- The Android app only receives messages while it's open. Its message key relies on Android keeping apps apart, so root access can read it.
- The Windows installer isn't signed, so Windows warns about it. Certificates cost money.
- With several gateway processes, someone connected to two of them can briefly show as offline, and each process counts rate limits on its own.
- The shared media list reads the whole conversation, which gets slow with very long histories.
- Firefox and Safari have not been tested. The browser tests run in Chrome.
