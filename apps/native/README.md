# The apps

Whispr for Windows, with Android on the way: the code is written with it in mind, but nobody has built or tested that version yet. It's one small Rust program ([Tauri](https://tauri.app)) around the same interface and encryption code as the website, with three differences:

- **Messages stay.** They live in one SQLite file that belongs to the app. Browsers can clear what a website stored, and nothing clears this but you.
- **The code comes with the app.** The server can't hand you a changed version, which it could on the website.
- **It keeps running.** On Windows, closing the window leaves it in the tray, so messages keep arriving.

Every record is encrypted before it reaches the database (AES-256-GCM). On Windows, the key is protected by the Windows account you're signed in to. On Android, it's in storage that only Whispr can open.

## Build one for your server

An app talks to one server, which you choose while building it. You need [Rust](https://rustup.rs), and on Windows the C++ build tools from Visual Studio.

```sh
WHISPR_SERVER=https://chat.example.org npx pnpm@12 --filter @whispr/native app
```

For Android you also need the Android SDK and NDK, and a signing key. Run `npx tauri android init` in this folder once, then:

```sh
WHISPR_SERVER=https://chat.example.org npx pnpm@12 --filter @whispr/native app android
```

Both put the installer and `apps.json` in `out/`. Copy that folder to your server as described in [DEPLOYMENT.md](../../DEPLOYMENT.md#offer-the-apps), and the download page, the suggestion in the browser and the update notice all follow from it.

## Test

```sh
cargo test
```

`e2e/native.spec.ts` drives the finished Windows app: it signs in, takes over from a browser, gets killed, and has to come back with everything. The comment at the top of that file says how to run it.
