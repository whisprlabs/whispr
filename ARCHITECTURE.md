# Architecture

## The idea in one paragraph

The server is an ordered mailbox. For each conversation it hands out sequence numbers, stores ciphertext until every device has it, and decides who may post. Everything that needs to understand a message happens on devices: encryption, permissions inside a group, search, previews, notifications.

## Parts

```mermaid
flowchart TB
  subgraph Device
    UI["apps/web"] --> SDK["packages/sdk"]
    SDK --> C["packages/crypto (MLS)"]
    SDK --> I[("IndexedDB, or SQLite in the apps. Sealed")]
  end
  SDK -- "HTTPS: every write" --> API
  GW -- "WebSocket: hints and new ciphertext" --> SDK
  subgraph Server["apps/server"]
    API --- BUS["shared state"]
    GW["gateway"] --- BUS
    W["worker"]
  end
  API --> PG[("Postgres")]
  W --> PG
  API --> FS[("file storage")]
  BUS -. "more than one process" .- R[("Redis")]
```

One Node process runs all three roles by default. `ROLES=api`, `gateway` and `worker` split them, and then `REDIS_URL` is required so that they hear each other. Node runs the TypeScript directly, so the server has no build step.

## Messages

1. The SDK saves the message locally and in an outbox, then shows it.
2. It encrypts for the current MLS epoch, saves the advanced key state, and only then sends. A crash in between can never use one key twice.
3. The server checks membership and epoch in one transaction, assigns the next `seq`, and stores the ciphertext. `clientId` makes a retry return the first result instead of a duplicate.
4. The gateway pushes it to connected devices. Each applies it, saves message and key state together, and acknowledges.
5. The worker deletes it once every live device has acknowledged.

The socket is only a shortcut. After any gap, a device compares its cursor with the server and fetches what it missed.

## Mail

Mail doesn't use MLS. It goes to people who may have no conversation yet, waits much longer, and can come from outside, where there is no group to join.

1. Every device has a mail key, signed by its device key.
2. The sender packs subject, text and files, signs that with the mail's id, and encrypts it once. The key to it is sealed with HPKE to each device of every recipient, and to the sender's own other devices.
3. The server checks that the sealed keys match the devices it knows, stores one file, and tells everyone.
4. Each device fetches it, checks it, stores it, and says so. After the last one, the server deletes it.

Reading and deleting are synced with small sealed notes between someone's own devices, so the server doesn't learn what was read. Email from outside is sealed by the server the moment it arrives, without parsing it, and is marked inside as unsigned. From there it takes the same path.

## The apps

`apps/native` is a Rust program that shows the same interface from its own files. It adds what a page can't have: a SQLite store behind the SDK's `Store` interface, a key protected by the system, a tray icon, save dialogs and notifications. Everything else, encryption included, is the code the website runs. `apps/web/src/lib/platform.ts` is where the two part ways.

## Groups and devices

A conversation is one MLS group whose members are devices, not people. A direct message is a group with the devices of two people in it. That makes linking, removing, recovering and membership changes the same operation: make the tree match the server's roster.

- **Commits** change the tree. The server accepts one per epoch (compare and swap), and the losers fetch, apply and try again.
- **Reconciling** (`#reconcile` in the SDK) runs before sending and after roster changes. It adds missing devices, removes the ones that shouldn't be there, and founds a new group with a higher `generation` when no device holds the old one.
- **A device that lost its state** says so. The others remove it and add it again.
- **Content permissions** such as who may rename or delete are checked by each recipient against the MLS sender, because the server can't see what a message does.

## Trust

Devices remember each other's public keys on first sight. A changed key for a known device is refused. A new device is allowed and announced in the conversation, and it clears any verification. Safety numbers hash the full set of keys on both sides.

## Choices

| Choice                      | Why                                                            | Cost                                                 |
| --------------------------- | -------------------------------------------------------------- | ---------------------------------------------------- |
| MLS for direct messages too | One mechanism, and several devices come for free               | Slightly larger messages than a pairwise ratchet     |
| History stays on devices    | The server has nothing to leak                                 | A new device starts empty unless you import a backup |
| One tab at a time           | Two tabs advancing the same keys would corrupt them            | Opening a second tab asks which one to use           |
| Files on disk               | Nothing else to run                                            | One server only. An S3 driver is a new `BlobStore`   |
| Postgres for the queue      | Ordering and deletion in one transaction                       | Throughput per conversation is one row lock          |
| CSS transitions, no Motion  | The interface barely moves, so a library would only add weight |                                                      |

Known limits are marked with `shortcut:` in the code, together with when to replace them.
