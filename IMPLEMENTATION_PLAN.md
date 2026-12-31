# Implementation plan

The order the work was done in, and what's next. [PROGRESS.md](PROGRESS.md) says what state each feature is in.

## Done

1. Threat model and protocol choice, before any code
2. `packages/crypto`: MLS, files, backups, safety numbers, with the official test vectors
3. `packages/protocol` and `packages/database`: shared validation and schema
4. `apps/server`: accounts, devices, conversations, ordered delivery, gateway, cleanup
5. `packages/sdk`: sync, outbox, group repair, tested against the real server
6. `apps/web`: messaging, public pages, admin
7. Browser, accessibility and load checks
8. Docs, CI, Docker

## Next, in this order

1. **An independent review** of `packages/crypto` and the SDK's handling of group state. Everything else matters less.
2. **Key transparency**, so a server that swaps keys gets caught without people comparing numbers.
3. **Passkeys** through WebAuthn, next to passwords.
4. **S3 file storage.** One new class with the interface in `apps/server/src/blob-store.ts`. This is what allows more than one server.
5. **Desktop app.** Electron around the existing web build. A signed build would also remove the need to trust the server's JavaScript on every load.
6. **Calls.** WebRTC with keys exported from the MLS group, and a TURN server so people don't learn each other's addresses.
7. **Public channels.** These can't be end-to-end encrypted in a meaningful way, so they need their own storage, moderation and very clear labels.

## Picking this up

Start with [ARCHITECTURE.md](ARCHITECTURE.md), then `packages/sdk/src/client.ts`, which holds most of the hard parts. `pnpm test` covers the server and SDK together. Known limits are marked `shortcut:` in the code.
