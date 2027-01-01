<p align="center">
  <img src="apps/web/public/icon.svg" width="88" alt="Whispr logo" />
</p>

<h1 align="center">whispr.</h1>

<p align="center">
  <strong>Private by design, not by permission.</strong><br />
  End-to-end encrypted messaging that doesn't want your phone number.
</p>

<p align="center">
  <a href="https://github.com/whisprlabs/whispr/actions/workflows/ci.yml"><img src="https://github.com/whisprlabs/whispr/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-f43f5e" alt="License: AGPL 3.0" /></a>
</p>

![A conversation in Whispr on desktop](docs/images/app.png)

You pick a username and a password. That's the whole sign up. Every message, photo and reaction is encrypted on your device before it leaves, and the server passes along something it can't read.

> [!WARNING]
> **Whispr is new and nobody independent has reviewed it.** Not this code, and not the MLS library it builds on. Please don't use it where a mistake could put someone in danger. [What we defend against, and what we can't](THREAT_MODEL.md).

## What the server gets

This is the same conversation as the person sees it, and as the server does. It's a switch on the home page, and the ciphertext is made in your browser while you look at it.

![The home page showing the encrypted side of an example conversation](docs/images/server-view.png)

It still learns who talks to whom, when, and roughly how much. We list [every field it stores](PRIVACY_ARCHITECTURE.md) instead of pretending otherwise.

## What works

<img align="right" width="230" src="docs/images/phone.png" alt="The same conversation on a phone" />

- Direct messages and groups of up to 100, always encrypted
- Up to 10 devices each, with approval by comparing a code
- Photos, video, files up to 25 MB and voice messages
- Replies, reactions, mentions, editing, deleting, forwarding, pins
- Mail for verified accounts, with subjects, threads and files, sent to usernames with the same end-to-end rule. They can also turn on an address that writes to and hears from normal email services, which [isn't end-to-end encrypted](PRIVACY_ARCHITECTURE.md)
- Disappearing messages, drafts, saved messages, archive
- Search that runs on your device
- Safety numbers, and a notice when somebody's keys change
- Message requests, blocking, reports, detailed privacy settings
- Verified and staff badges, and an admin page that can handle an account but not read its chats
- Offline reading and writing, encrypted backups
- A Windows app and an Android app that keep your messages for good, and take over the ones in your browser
- Any accent colour, seven fonts, five emoji styles, bubble and corner styles, in dark, black or light
- Keyboard control, phone layout, and a switch that turns all motion off

**Not yet:** voice and video calls, public channels, push notifications, apps for iPhone, Mac and Linux, more languages. [PROGRESS.md](PROGRESS.md) keeps the honest list.

<br clear="right" />

## Try it

You need [Node 26](https://nodejs.org). That's it: the database is downloaded and started for you.

```sh
git clone https://github.com/whisprlabs/whispr && cd whispr
npx pnpm@12 install && npx pnpm@12 dev
```

Open <http://localhost:4601>. To talk to yourself, open a second browser or a private window and make another account.

Want it on a server? [DEPLOYMENT.md](DEPLOYMENT.md) has a Docker Compose setup.

## How it works

```mermaid
flowchart LR
  A["Your device<br/>keys, messages, search"] -- ciphertext --> S["Server<br/>orders and forwards"]
  S -- ciphertext --> B["Their devices<br/>keys, messages, search"]
  S --- P[("Postgres<br/>ciphertext until delivered")]
  S --- F[("Encrypted files")]
```

Conversations use [Messaging Layer Security](https://www.rfc-editor.org/rfc/rfc9420), the IETF standard for encrypting groups. Every device is its own member with its own keys, and those keys move on as people send, join and leave. We didn't invent any cryptography, and the standard's official test vectors run in our tests.

| Folder              | What's in it                                                           |
| ------------------- | ---------------------------------------------------------------------- |
| `apps/web`          | The app, the public site and the admin page. React, Tailwind, Vite     |
| `apps/native`       | The Windows and Android apps. Rust, Tauri, SQLite                      |
| `apps/server`       | API, WebSocket gateway and cleanup worker. Fastify, Postgres           |
| `packages/crypto`   | MLS, file encryption, safety numbers                                   |
| `packages/sdk`      | The client without a screen: sync, storage, retries. Write your own UI |
| `packages/protocol` | Types and validation shared by both sides                              |
| `packages/database` | Schema and migrations                                                  |
| `infrastructure`    | Docker Compose, and the Worker that carries normal email               |

[ARCHITECTURE.md](ARCHITECTURE.md) goes deeper, and [why MLS](docs/security/protocol-selection.md) covers what else we looked at. [DESIGN.md](DESIGN.md) explains how it looks and moves, and why.

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) is short. For anything security related, [report it privately](SECURITY.md) first.

## License

[AGPL 3.0](LICENSE). Use it, change it, host it. If you run a changed version for other people, share your changes with them.

The bundled fonts are under the [SIL Open Font License](https://openfontlicense.org). Twitter's emoji are [Twemoji](https://github.com/jdecked/twemoji), graphics under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Android's are [Noto Color Emoji](https://github.com/googlefonts/noto-emoji).
