# SynergyBooks for Android

A native app for the parts of [Books](../../apps/books) a phone does best. Kotlin and Jetpack
Compose, on the shared look in [`mobile/synergy-ui`](../synergy-ui).

- **Snap a receipt**: the store, date and total are read from the photo on the phone, and the
  category comes from the last choice for that place. Photos and PDFs can also be shared to the app.
- **Bank lines**: Books' suggestion for each line, with one tap to add, match or leave out, and one
  to add every line it is sure about. Added lines can be undone, which voids their entries.
- **Approvals**: expenses with their receipts, and bills with their lines.
- **Home**: cash, this month's spending against the budget, and what needs you.

It uses the same API as the web app and needs nothing added to the server. Nothing is posted to the
ledger until a person taps Add, Match or Approve. Bank lines, bills and cash show only to admins,
managers and accountants; expense approval follows `canApprove` from Books. Vendor tax numbers are
never read or shown.

## Sign-in

People sign in on the suite's own page inside the app. The gateway's session cookies are then
encrypted with a key held in the Android Keystore, removed from the web view, and sent with each API
call. When the gateway redirects a call to sign-in, the app renews the session, or asks the person to
sign in again. Passkeys don't work on the in-app page, so its button is hidden there; a password and code do.

The app locks after two minutes in the background when the phone has a screen lock. Backups are off.

## Build

Android Studio's JDK and SDK platform 37.2.

```sh
./gradlew :app:testDebugUnitTest
./gradlew :app:assembleRelease -PbooksServer=https://books.example.com -PbooksSigning=/path/to/signing.properties
```

`booksServer` is the address of Books. Without it the app opens on sample data only.
`booksSigning` is a file outside the repository with `storeFile`, `storePassword`, `keyAlias` and
`keyPassword`. Every update must be signed with the same key.

## Test against a copy of Books

`test/stack.sh DIR` runs Books, the suite's sign-in and the gateway in Docker with made-up data, on
port 19443. The emulator reaches it at `https://books.10-0-2-2.sslip.io:9443` once the computer's
port 9443 leads there. Its certificate authority is written to `DIR/root.crt` and the test login's
password to `DIR/.env`. Build the `check` type with `-PbooksCheckRes=RES`, where `RES/raw/test_ca.crt`
is that certificate and `RES/xml/network_security.xml` trusts it.

## Text reader

Receipts are read by [ML Kit](https://developers.google.com/ml-kit/terms), bundled in the app. The
photo and text stay on the phone. ML Kit sends Google usage and performance information, which the app
tells people on the receipt screen and in the menu.
