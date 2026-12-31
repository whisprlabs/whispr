# Progress

Last updated 31 December 2026. **Whispr is experimental. No independent security review has happened.**

## Working

| Area          | What                                                                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts      | Username and password, eight recovery codes, password change, deletion                                                                                      |
| Devices       | Up to 10, approved by comparing a code, revocable, takeover when the others are lost                                                                        |
| Messages      | Direct and group (100 people), replies, reactions, mentions, edits, deletion, forwarding, pins, formatting, drafts, receipts, typing, disappearing messages |
| Files         | Encrypted images, video, audio and files to 25 MB, voice messages, shared media list                                                                        |
| Groups        | Roles, announce only, names and descriptions the server can't read                                                                                          |
| Trust         | Key pinning, key change notices, safety numbers                                                                                                             |
| Safety        | Message requests, blocking, reports with chosen messages, badges, admin page with an account panel, one-way staff messages and an audit log                 |
| On the device | Sealed storage, search, saved messages, archive, encrypted backups, offline outbox                                                                          |
| Interface     | Dark, black and light themes, accents, fonts, emoji styles, phone layout, keyboard use, screen reader labels                                                |
| Apps          | Windows app with its own message store, tray and update notice. History moves from a browser in one step                                                    |
| Operations    | Docker Compose, health checks, hourly cleanup, optional Redis                                                                                               |

## Not built

Nothing in the app pretends these exist.

| Feature                                                     | What's in the way                                                                |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Voice and video calls, screen sharing                       | WebRTC and key export from MLS, plus a TURN server to run                        |
| Public channels and discovery                               | Needs separate, unencrypted storage and moderation                               |
| Android app                                                 | Shares the Windows app's code. Not built or tested yet                           |
| Apps for iPhone, Mac and Linux                              | The code should mostly carry over. Needs those systems to build and test on      |
| Passkeys                                                    | Not started                                                                      |
| Notifications while the app is closed                       | Web Push goes through Google, Apple or Mozilla, so it needs careful design       |
| QR device linking, group invite links, join approval        | Not started. Devices link with a comparison code, and admins add people directly |
| Recovery by email                                           | Left out for now. It would tie accounts to an address                            |
| S3 storage                                                  | Interface is there, only the disk version is written                             |
| Resumable uploads                                           | A failed upload starts over                                                      |
| Encrypted backups on the server                             | Backups are files you keep yourself                                              |
| Stickers, GIFs, scheduled messages, custom folders, banners | Not started                                                                      |
| Several accounts at once, more languages                    | Not started                                                                      |
| Appeals, feature flags, incident tools                      | Not started                                                                      |
| Link previews                                               | Left out on purpose. See [PRIVACY_ARCHITECTURE.md](PRIVACY_ARCHITECTURE.md)      |

## Known limits

- `ts-mls`, the MLS library, has not been audited either.
- First contact is trust on first use. A server could lie about a key until people compare safety numbers.
- One tab at a time per browser.
- The Windows installer isn't signed, so Windows warns about it. Certificates cost money.
- With several gateway processes, someone connected to two of them can briefly show as offline, and each process counts rate limits on its own.
- The shared media list reads the whole conversation, which gets slow with very long histories.
- Firefox and Safari have not been tested. The browser tests run in Chrome.
