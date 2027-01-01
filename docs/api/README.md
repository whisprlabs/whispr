# API

For writing a client. If yours runs JavaScript, use [`packages/sdk`](../../packages/sdk) instead: it handles ordering, retries and group repair, which is most of the work. Shapes and limits are Zod schemas in [`packages/protocol/src`](../../packages/protocol/src), and those are the reference.

Everything is under `/api/v1`. Bodies are JSON unless noted. Errors look like this:

```json
{ "error": { "code": "epoch_conflict", "message": "..." } }
```

**Authentication** is the `__Host-whispr` cookie set by registering, signing in or recovering. An account with two-step sign-in answers `/auth/login` with `401` and `code_needed` until `code` holds six digits from the authenticator app. Every request that isn't a `GET`, and the WebSocket upgrade, needs an `Origin` header equal to the server's `ORIGIN` or `OLD_ORIGIN`. The installed apps come from `https://tauri.localhost` instead, an address no website can have. They get their session in the `x-whispr-session` response header, and send it as `Authorization: Bearer`, or as the second WebSocket protocol after `whispr`.

**A new device** starts unapproved, unless it's the only one. Until then it can only see its own account and devices.

| Method and path                                                    | What it does                                                                                                                       |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register`, `/auth/login`, `/auth/recover`              | Start a session for a new device with its keys                                                                                     |
| `POST /auth/passkey/options`, then `POST /auth/passkey`            | The same with a passkey instead of a password and code. Browsers only                                                              |
| `POST /auth/logout`                                                | End it and remove the device                                                                                                       |
| `GET`, `PATCH /me`                                                 | Profile and privacy settings                                                                                                       |
| `POST /me/password`, `/me/recovery-codes`, `/me/delete`            | Need the password again                                                                                                            |
| `PUT /me/two-step`, `POST /me/two-step/off`                        | Two-step sign-in, with the password. Turning it on takes the secret and a working code                                             |
| `GET /me/passkeys`, `DELETE /me/passkeys/:id`                      | Passkeys on this account                                                                                                           |
| `POST /me/passkeys/options`, then `POST /me/passkeys`              | Add one. The first needs the password                                                                                              |
| `GET /devices`, `POST /devices/:id/approve`, `DELETE /devices/:id` | Review devices                                                                                                                     |
| `POST /devices/takeover`                                           | Remove all other devices, with the password                                                                                        |
| `GET`, `PUT /key-packages`                                         | How many are left, and replacing them                                                                                              |
| `GET /users/lookup?username=`                                      | Exact match only                                                                                                                   |
| `GET /contacts`, `DELETE /contacts/:id`                            | People who accepted each other                                                                                                     |
| `GET /blocks`, `PUT`, `DELETE /blocks/:id`                         | Blocking                                                                                                                           |
| `POST /reports`                                                    | Report someone                                                                                                                     |
| `GET /official`, `POST /official/read`                             | Messages from the server's staff. Plain text, and there is no way to answer                                                        |
| `GET /admin/users/:id`                                             | Admins: profile and counts for one account, never who they talk to                                                                 |
| `POST /admin/users/:id/moderate`                                   | Admins, with password and reason: `reset`, `badges` or `message`                                                                   |
| `GET`, `POST /conversations`, `GET`, `PATCH /conversations/:id`    | List, open, read the roster, set announce only                                                                                     |
| `POST /conversations/:id/accept`, `/decline`                       | Answer a request                                                                                                                   |
| `POST /conversations/:id/members`                                  | Add people                                                                                                                         |
| `PATCH`, `DELETE /conversations/:id/members/:userId`               | Change a role, remove someone or leave                                                                                             |
| `GET /conversations/:id/messages?after=`                           | Ciphertext after a sequence number                                                                                                 |
| `POST /conversations/:id/messages`                                 | Send. `409 epoch_conflict` means fetch, apply and encrypt again                                                                    |
| `POST /conversations/:id/commits`                                  | Change the MLS group. The device lists must match the roster                                                                       |
| `POST /conversations/:id/claim`                                    | Take one key package for each device being added                                                                                   |
| `POST /conversations/:id/rejoin`                                   | This device lost its group state                                                                                                   |
| `POST /conversations/:id/read`                                     | Move the read marker                                                                                                               |
| `GET /welcomes`, `DELETE /welcomes/:id`                            | MLS Welcomes waiting for this device                                                                                               |
| `POST /blobs?conversationId=`, `GET /blobs/:id`                    | Raw bytes, encrypted by the client. No conversation means an avatar                                                                |
| `PUT /mail/key`                                                    | The signed key that mail for this device is sealed to                                                                              |
| `POST /mail/roster`                                                | The devices, with keys, that a mail to these people has to be sealed to                                                            |
| `POST /mail`                                                       | Send. Four bytes of length, the envelope as JSON, then the sealed mail. `409 roster_changed` means fetch the roster and seal again |
| `GET /mail`, `GET`, `DELETE /mail/:id`                             | What waits for this device, its bytes, and saying that they are stored                                                             |
| `POST /mail/email`                                                 | Send normal email, readable for the server. Repeating the same `id` within an hour doesn't send it again                           |
| `PUT /mail/address`                                                | Turn my address for normal email on or off                                                                                         |

`GET /healthz` says the process is up. `GET /readyz` also checks the database.

## WebSocket

Connect to `/api/v1/ws` and send `{"t":"hello","v":1}`. After `ready`, send `ping` within every `heartbeatMs`. Event shapes are in [`socket.ts`](../../packages/protocol/src/socket.ts). Treat events as hints: on `ready`, compare each conversation's `lastSeq` with your own and fetch the rest.

## Inside the ciphertext

An MLS `PrivateMessage` whose payload is the JSON in [`content.ts`](../../packages/protocol/src/content.ts). Check permissions yourself against the MLS sender, because the server can't.

Mail needs the verified badge, for writing and for being written to. It doesn't use MLS. What is inside one is described in [`packages/crypto/src/mail.ts`](../../packages/crypto/src/mail.ts) and [`mail.ts`](../../packages/protocol/src/mail.ts). Check the signature against the key you pinned for the sending device, and that the mail was meant for you.
