# Contributing

Hi! Small fixes can go straight to a pull request. For something bigger, open an issue first so nobody builds the same thing twice.

```sh
npx pnpm@12 install
npx pnpm@12 dev         # app on http://localhost:4601
npx pnpm@12 test        # unit and server tests, with a throwaway Postgres
npx pnpm@12 build && npx pnpm@12 e2e   # browser tests, needs Chrome
npx pnpm@12 lint && npx pnpm@12 typecheck && npx pnpm@12 format
```

A few things we hold on to:

- **The server never gets plaintext.** If a feature needs it to read messages, the feature changes, not the rule.
- **No homemade cryptography.** Changes to `packages/crypto` need a test and a reason.
- **No buttons for things that don't work yet.**
- **Say what's true.** No "military grade", no invented numbers.
- Bug fixes come with a test that fails without them.

By contributing you agree that your work is released under the [AGPL 3.0](LICENSE). Please also follow the [community guidelines](docs/COMMUNITY_GUIDELINES.md).
