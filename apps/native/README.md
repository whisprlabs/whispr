# The apps

Whispr for Windows and Android. It's one small Rust program ([Tauri](https://tauri.app)) around the same interface and encryption code as the website, with three differences:

- **Messages stay.** They live in one SQLite file that belongs to the app. Browsers can clear what a website stored, and nothing clears this but you.
- **The code comes with the app.** The server can't hand you a changed version, which it could on the website.
- **It keeps running.** On Windows, closing the window leaves it in the tray, so messages keep arriving. On Android they arrive while the app is open, because waking it up would need Google's push service.

Every record is encrypted before it reaches the database (AES-256-GCM). On Windows, the key is protected by the Windows account you're signed in to. On Android, it's in storage that only Whispr can open, and Whispr keeps itself out of Google's backups. Someone with root on the phone can get at it.

## Build one for your server

An app talks to one server, which you choose while building it. You need [Rust](https://rustup.rs), and on Windows the C++ build tools from Visual Studio.

```sh
WHISPR_SERVER=https://chat.example.org npx pnpm@12 --filter @whispr/native app
```

For Android you also need Java 17, the Android SDK (platform 36) and NDK, and Rust's Android parts:

```sh
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
export ANDROID_HOME=... NDK_HOME=...
```

Phones only accept signed apps, and only take an update signed with the same key. Make one, keep it outside this folder and back it up. If you lose it, everybody has to uninstall Whispr, and their messages go with it.

```sh
keytool -genkeypair -keystore whispr.jks -alias whispr -keyalg RSA -keysize 4096 -validity 10000
```

Next to it, write a `signing.properties`:

```
storeFile=/full/path/to/whispr.jks
password=...
keyAlias=whispr
```

```sh
WHISPR_SIGNING=/full/path/to/signing.properties WHISPR_SERVER=https://chat.example.org npx pnpm@12 --filter @whispr/native app android
```

Both put the installer and `apps.json` in `out/`. Copy that folder to your server as described in [DEPLOYMENT.md](../../DEPLOYMENT.md#offer-the-apps), and the download page, the suggestion in the browser and the update notice all follow from it.

## Test

```sh
cargo test
```

`e2e/native.spec.ts` drives the finished apps: it signs in, takes over from a browser, gets killed, and has to come back with everything. CI runs it in an Android emulator. The comment at the top of that file says how to run it.
