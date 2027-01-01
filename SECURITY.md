# Security policy

Whispr has had no independent security review. Only the latest commit on `main` gets fixes.

## Reporting

Please use [GitHub's private reporting](https://github.com/whisprlabs/whispr/security/advisories/new), not a public issue. It helps to include:

- what an attacker could do, and what they need first
- steps or a small script that shows it
- the commit you tested

This is a small project, so a first reply can take a few days. There is no paid bounty. We credit you in the advisory unless you'd rather not.

## Ground rules

Use your own accounts and preferably your own server. Don't read, change or keep other people's data, and don't slow the service down for others. If you stick to that, we won't take action against you for looking.

## What counts

Especially interesting: anything that lets the server or a stranger read messages, join a group unseen, bypass device approval, or act as somebody else.

Already known and documented in [THREAT_MODEL.md](THREAT_MODEL.md): the server sees metadata, first contact is trust on first use, a web app trusts the server that delivers it, and people can keep copies of disappearing messages.

## Practices

- One fixed MLS ciphersuite, checked against the official test vectors
- Argon2id passwords, hashed session tokens, `HttpOnly` cookies, an origin check on every write
- Optional two-step sign-in with an authenticator app, and passkeys that check the person holding them
- A strict content security policy with no third-party requests
- Locked dependencies, an allowlist for install scripts, and `pnpm audit` in CI
