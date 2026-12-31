# Verification

Run on 31 December 2026, on Windows 11 with Node 26.12, pnpm 12.31 and Chrome. The setup, restart, build and audit checks ran on a fresh clone. Docker and Redis were checked by [CI](https://github.com/whisprlabs/whispr/actions) on Linux.

## Setup

- Node 26 and Git. Chrome for the browser tests. No database or Docker needed.
- Start: `npx pnpm@12 install && npx pnpm@12 dev`, then open <http://localhost:4601>

## Checks

| Criterion                                      | Command or action                                                                                    | Expected                                                         | Observed                                                                                     | Result  |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------- |
| Starts with one command                        | The command above                                                                                    | App and API answer                                               | Ready 14 s after `dev` the first time, 5 s the second                                        | PASS    |
| Data survives a restart                        | Register, kill everything, start again, sign in                                                      | Signed in                                                        | Signed in                                                                                    | PASS    |
| Encryption matches the standard                | `pnpm test`, `packages/crypto`                                                                       | All official vectors pass                                        | 29 of 29, of which 18 are MLS working group vectors                                          | PASS    |
| Server, delivery, devices, groups, permissions | `pnpm test`, `apps/server` with real clients and Postgres                                            | All pass                                                         | 53 of 53                                                                                     | PASS    |
| No plaintext or addresses on the server        | Part of the server tests: search a dump, the files and the logs                                      | Nothing found                                                    | Nothing found                                                                                | PASS    |
| Interface units                                | `pnpm test`, `apps/web`                                                                              | All pass                                                         | 10 of 10                                                                                     | PASS    |
| Main flows in a browser                        | `pnpm build && pnpm e2e`                                                                             | All pass, no console errors                                      | 30 of 30                                                                                     | PASS    |
| Accessibility (axe, WCAG A and AA)             | Part of the browser tests: public pages, app in three themes                                         | No violations                                                    | None                                                                                         | PASS    |
| Any accent stays readable                      | `apps/web/test/accent.test.ts`: over 100 colours, 3 themes, 3 bubble styles. Also axe on a real chat | At least 4.5:1 for text                                          | As expected. A first version failed at 4.46:1                                                | PASS    |
| Look settings                                  | `e2e/look.spec.ts`                                                                                   | Fonts and emoji load, choices survive a reload and reach the app | As expected                                                                                  | PASS    |
| Reduced motion, in the app and the system      | `e2e/look.spec.ts`                                                                                   | No running animations                                            | None                                                                                         | PASS    |
| Home page wave stops using the processor       | Animation frames counted each second for 9 s                                                         | None once it rests                                               | None after 4 s                                                                               | PASS    |
| Phone layout and 44 px targets                 | Part of the browser tests                                                                            | No sideways scrolling, targets fit                               | As expected                                                                                  | PASS    |
| Load                                           | `node apps/server/test/load.ts http://localhost:4610 20 15`                                          | Every message arrives                                            | 1460 of 1460 at 97 per second. Median 56 ms, p95 69 ms, send to decrypted                    | PASS    |
| Types, lint, format                            | `pnpm typecheck && pnpm lint && pnpm format:check`                                                   | Clean                                                            | Clean                                                                                        | PASS    |
| Dependencies                                   | `pnpm audit --prod --audit-level high`                                                               | Nothing high or critical                                         | One moderate and one low, both in `glob` through `@fastify/static`                           | PASS    |
| Events and presence through Redis              | CI, `test` job with Redis                                                                            | Same tests pass                                                  | 53 of 53. Earlier runs exposed a shutdown bug and a message stuck after a rejoin, both fixed | PASS    |
| Docker image and Compose file                  | CI, `docker` job                                                                                     | Healthy, serves the page                                         | Healthy, page served                                                                         | PASS    |
| Several server processes at once               |                                                                                                      | Messages cross between them                                      | Not tried. The Redis tests use one process                                                   | NOT RUN |
| Firefox, Safari, real phones                   |                                                                                                      |                                                                  |                                                                                              | NOT RUN |
| Independent security review                    |                                                                                                      |                                                                  |                                                                                              | NOT RUN |

## Evidence

- [Desktop](verification/desktop.png) and [phone](verification/mobile.png), taken from the running app with three real accounts
- Tests: [`packages/crypto/test`](packages/crypto/test), [`apps/server/test`](apps/server/test), [`apps/web/test`](apps/web/test), [`e2e`](e2e)

## Limitations

- The Apple emoji style only works on Apple devices, and wasn't tried on one.
- The load test ran client and server on one laptop with 40 people. It shows nothing is slow at that size, not where the ceiling is.
- A few controls have only been checked through the server, not clicked in a browser: editing group details, making someone an admin, admin-only writing, and turning notifications on.
- Automated accessibility checks catch only part of what matters. Nobody has tried it with a screen reader yet.
- The two `glob` advisories concern ignore patterns, which the server doesn't use.
- What isn't built is listed in [PROGRESS.md](PROGRESS.md).
