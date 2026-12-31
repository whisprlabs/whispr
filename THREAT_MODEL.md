# Threat model

Whispr has had no independent security review. Treat it as experimental.

## What is protected

Message text, attachments, reactions, edits, group names and group descriptions in DMs and groups. These are encrypted on the sending device and decrypted on approved recipient devices.

## What is not

The server sees who talks to whom, when, message sizes, group membership, roles, delivery and read positions, and typing activity. Profiles are readable by the server. See [PRIVACY_ARCHITECTURE.md](PRIVACY_ARCHITECTURE.md).

## Adversaries and answers

| Threat                                                        | Mitigation                                                                                                                                                   | What remains                                                                                                 |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Server or database breach                                     | Only MLS ciphertext is stored, and it is deleted after delivery. Tokens and recovery codes are stored as SHA-256 hashes, passwords as Argon2id.              | Metadata and profiles are exposed.                                                                           |
| **Malicious server substitutes a key or adds a ghost device** | Clients pin device keys, reject a changed key for a known device, show a notice for each new one, and offer safety numbers.                                  | First contact is trust-on-first-use. A new device is visible, not blocked. There is no key transparency log. |
| **Malicious server ships bad JavaScript**                     | Strict CSP, no third-party scripts, source is public.                                                                                                        | A web app trusts its server on every load. This cannot be fixed in a web client.                             |
| Encryption downgrade                                          | One hardcoded ciphersuite. No plaintext message path exists in the API.                                                                                      | None known.                                                                                                  |
| Replay                                                        | MLS generations are single-use. The server enforces one commit per epoch and unique client IDs.                                                              | The server can withhold or delay messages.                                                                   |
| Broken access control                                         | Every route resolves the caller from the session, never the payload. Membership and device state are checked in SQL. Tested per route in `apps/server/test`. |                                                                                                              |
| Unauthorized WebSocket subscriptions                          | Clients cannot subscribe to a conversation. The server derives delivery from membership.                                                                     |                                                                                                              |
| Session theft                                                 | `HttpOnly`, `Secure`, `SameSite=Strict` cookies, revocable per device. The apps keep a token in their sealed store.                                          | Malware on the device wins.                                                                                  |
| CSRF                                                          | `SameSite=Strict` plus an `Origin` check on every write and WebSocket upgrade. The apps' origin never gets or uses a cookie.                                 |                                                                                                              |
| XSS                                                           | React escaping, no HTML rendering of messages, CSP without inline scripts.                                                                                   | A successful XSS could read local messages.                                                                  |
| SQL injection                                                 | Parameterised queries through Drizzle, Zod on every input.                                                                                                   |                                                                                                              |
| SSRF                                                          | The server never fetches a URL supplied by a user. That is why link previews are absent.                                                                     |                                                                                                              |
| Account enumeration                                           | Login gives one answer for every failure and does equal hashing work. Lookup is exact-match, rate limited, and can be turned off.                            | Registration reveals whether a name is taken.                                                                |
| Password guessing                                             | Argon2id and rate limits per account and per keyed address hash.                                                                                             | Weak passwords remain weak.                                                                                  |
| Malicious attachments                                         | Only raster images, video and audio render inline, from `blob:` URLs. Everything else is download only. SVG and HTML never render.                           | Decoder bugs in the browser.                                                                                 |
| Lost or stolen device                                         | Revoking it ends its session and the next commit removes it from every group.                                                                                | It keeps what it already decrypted.                                                                          |
| Supply chain                                                  | Locked dependency versions, install scripts allowlisted, audit in CI.                                                                                        | A compromised dependency would run in the client.                                                            |

## Deliberate limits

- **Disappearing messages** are a courtesy between clients. A recipient can always keep a copy.
- **Local storage encryption** uses a non-extractable WebCrypto key held in the same browser profile. It helps against casual file copying, not against someone who can run code as you. The Windows app's key is protected by the Windows account instead, with the same limit.
- **Account recovery** restores the account, never old messages. Contacts are told that your keys changed.
