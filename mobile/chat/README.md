# SynergyChat for Android

A native app for [Chat](../../apps/chat): channels, direct messages and alerts. Kotlin and Jetpack
Compose, on the shared look in [`mobile/synergy-ui`](../synergy-ui).

- **Home, DMs, Activity and More**: every conversation, channels to join, people to write to, unread
  messages and mentions, workspaces, and links to Drive, Meet and Planner. Conversations can be
  starred, and channels, workspaces and group messages started here. More also has the person's
  status, do not disturb, archived channels, and Later: saved messages, reminders and scheduled
  messages. A wide screen, such as an unfolded phone, shows the list beside the
  conversation.
- **Conversations**: threads, reactions, edits, mentions of people and teams, typing and who is
  online. Hold a message to pin it, save it, be reminded of it or mark it as unread. The composer has
  formatting, emoji with the workspace's own, photos, the camera, files and voice clips. Hold the send
  button to send later. `/task` opens a Planner card form.
- **Channel details**: members, adding people, files, pins, what to be told about, huddles, a
  whiteboard, leaving, archiving and deleting.
  Apps, Planner boards, agents and webhooks are set up here too.
- **Files**: photos zoom, and video and audio play in the app. Other files open in the phone's own
  apps. Anything on the phone can be attached, or shared into Chat from another app.
- **Whiteboard, Meet, Drive and Office** open inside the app, on top of the conversation. Word, Excel
  and PowerPoint files open in Office and save back to Drive. A huddle keeps running while the person
  reads other channels, with a bar to return or leave. One huddle runs at a time. The button at the top
  opens the same page in the browser.
- **Cards**: Planner cards and items from linked apps show with their state and can be changed in
  place.
- **Search** across every conversation the person can read, narrowed with `from:`, `in:`, `has:` and
  dates. A result opens at its message.
- **Alerts**: for direct messages and mentions, every message, or nothing. A message can be answered
  or marked as read from the alert. Each conversation can ask for more or be muted, do not disturb
  holds messages back, and reminders still come through. Choosing nothing stops the connection, so
  reminders then only show while the app is open.

It uses the same API as the web app. With an older server, the features it lacks are hidden.

## Alerts

The app keeps Chat's own live connection open in a foreground service, so no outside push service
sees the messages. It reconnects by itself, catches up on what it missed, and starts with the phone.
Android shows a quiet "Listening for new messages" line while it runs. Battery saving can hold
messages back while the phone sleeps; the notification settings link to that exception.

## Sign-in

People sign in on the suite's own page inside the app. The gateway's session cookies are then
encrypted with a key held in the Android Keystore, removed from the web view, and sent with each API
call. They are put back in the web view while a suite app is open there, and removed when the last one
closes. When the session ends, the app asks the person to sign in again. Passkeys don't work on the
in-app page, so its button is hidden there; a password and code do. Backups are off.

## Build

Android Studio's JDK and SDK platform 37.2.

```sh
./gradlew :app:testDebugUnitTest
./gradlew :app:assembleRelease -PchatServer=https://chat.example.com -PchatSigning=/path/to/signing.properties
```

`chatServer` is the address of Chat. `chatSigning` is a file outside the repository with `storeFile`,
`storePassword`, `keyAlias` and `keyPassword`. Every update must be signed with the same key.

## Test against a copy of Chat

`test/stack.sh DIR` runs Chat, Drive, the suite's sign-in and the gateway in Docker with made-up data,
on port 19443, or on `PORT`. With `PORT=9443` the emulator reaches it at
`https://chat.10-0-2-2.sslip.io:9443`. Its certificate authority is written to `DIR/root.crt` and the
test login's password to `DIR/.env`. Build the `check` type with `-PchatCheckRes=RES`, where
`RES/raw/test_ca.crt` is that certificate and `RES/xml/network_security.xml` trusts it.
