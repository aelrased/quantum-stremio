# Quantum Discover (Android)

A small native Android companion for a Quantum instance. It is a finder and launcher, not a
replacement for Stremio:

- **Movies & TV** — search or browse Cinemeta and open a title directly in Stremio.
- **Files** — search the server's file index through `/api/files`, with posters, hoster names,
  quality and a direct "open host page" action. Results are paired with the debrid provider or
  host login that can actually open them; locked rows lead to the debrid setup.
- **18+** — an explicit age confirmation switches to the adult file index.
- **Your Quantum config** — paste your addon install link in Setup; play links then carry that
  config, so FileJoker/K2S and debrid accounts already in the link are used.
- **Install in Stremio** — opens the addon install link with the `stremio://` scheme.

No account, no analytics, no server-side state. The install link is stored in the app's private
SharedPreferences and is treated like a password.

## Build

The hosted instance serves the current debug build at **<https://qntm.sh/download/android>**.

Requirements: JDK 17+ and Android SDK 36.

```bash
cd android
echo "sdk.dir=$HOME/Library/Android/sdk" > local.properties
./gradlew assembleDebug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`.

For a self-hosted instance over plain HTTP, the app allows cleartext traffic so a LAN server works.
Put a public instance behind HTTPS.

## Tests

The app is built in CI with `./gradlew assembleDebug`; the server-side `/api/files`,
`/api/files/suggest` endpoints and the config-carrying play links are covered by the Node test
suite.
