# Trusted Web Activity setup

Kite's TWA uses the production PWA at `https://learnpythonwithkite.vercel.app`
and the Android application ID `com.kite.learn` from `capacitor.config.json`.
The PWA manifest already provides the app name, start URL, theme colors, and
launcher icons Bubblewrap needs.

## Current status and remaining work

- [x] Production origin and Android application ID are recorded above.
- [x] A generator creates the Digital Asset Links statement after a release
  certificate fingerprint is provided.
- [x] `npm run build` copies `web/.well-known/` into the deployed public files
  and configures the JSON response headers.
- [ ] Generate the Bubblewrap Android project. No Android/TWA project is
  currently checked into this repository.
- [ ] Supply the release certificate SHA-256 fingerprint and generate the
  actual `assetlinks.json` file.
- [ ] Deploy the file and verify the live HTTPS endpoint and domain association.
- [ ] Build, install, and test a signed APK/AAB on Android, including fullscreen
  TWA verification and the browser fallback.

This workspace currently has no JDK, Android SDK tools, or Bubblewrap CLI, and
the release signing fingerprint has not been supplied. The source and
deployment preparation are ready, but the items above are required before the
TWA can be called complete.

## Generate the Android project

On a machine with Node.js, JDK 17, and Android SDK command-line tools:

```sh
npm install --global @bubblewrap/cli
bubblewrap init --manifest=https://learnpythonwithkite.vercel.app/manifest.webmanifest --directory=android-twa
```

Confirm the package ID is `com.kite.learn` when prompted. Keep the signing
keystore and its passwords private; do not add them to this repository. Use the
existing Play signing setup if this package has already been published.

## Create and publish Digital Asset Links

Set `TWA_SHA256_FINGERPRINT` to the certificate SHA-256 that signs the app
installed by users, then generate the statement and rebuild the public files:

```sh
TWA_SHA256_FINGERPRINT='AA:BB:…' npm --prefix web run twa:assetlinks
npm --prefix web run build
```

The build copies `web/.well-known/assetlinks.json` to the deployed
`/.well-known/assetlinks.json` path. For a Play-distributed app, use the **App
signing key certificate** fingerprint from Play Console, not the upload-key
fingerprint. For direct APK distribution, use the release certificate that
signs the APK.

## Validate and build

After the site deploys the file, verify that the URL returns the generated JSON
without redirects or an HTML error page, then validate and build the TWA:

```sh
bubblewrap validate --url=https://learnpythonwithkite.vercel.app
bubblewrap doctor
bubblewrap build
```

The Android project, release keystore, Play signing fingerprint, and live
domain verification must be completed on a machine with Android tooling and
the app's release credentials.
