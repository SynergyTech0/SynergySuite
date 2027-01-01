# SynergyChat

Team messaging for the Synergy suite. Channels (public/private), DMs, threads,
reactions, @mentions, unread counts, presence, typing indicators, search — all
real-time over WebSocket.

Messages (posts, replies, DMs and edits) are checked against the Admin center's data loss
prevention rules before they're saved (`server/compliance.js`): a block is refused, a warning
can be sent anyway with a reason, and every match is reported to the Admin center.

- **Server:** Node 22 + Express + ws + Postgres (no ORM), `server/`
- **Web:** React 18 + Vite, `web/`
- **Auth:** the suite gateway (Caddy + oauth2-proxy against SynergyAuth) sets the
  signed-in user's headers; `@synergy/identity` reads them and checks
  `PROXY_SHARED_SECRET` so the app can't be reached around the gateway.

## Local dev

```powershell
docker run -d --name schat-dev-pg -e POSTGRES_USER=chat -e POSTGRES_PASSWORD=chat `
  -e POSTGRES_DB=synergychat -p 5470:5432 postgres:16-alpine
npm install                     # from the repository root
npm run build:packages          # from the repository root
cd apps/chat/web; npm install; npm run build; cd ..
$env:DATABASE_URL='postgres://chat:chat@127.0.0.1:5470/synergychat'
$env:DEV_USER_EMAIL='you@example.com'; node server/index.js
# open http://localhost:3080  (use ?as=other@example.com to simulate a second user)
```

Vite dev server with HMR: `cd web; npm run dev` (proxies /api + /ws to :3080).

## Team service routes (Groups)

The Groups app owns Microsoft 365-style teams and pushes each one here as a workspace
(`server/teams.js`). These routes sit on the internal network only: they need
`x-proxy-auth-secret: $PROXY_SHARED_SECRET` (open without a secret outside production,
404 otherwise) and the gateway never forwards `/api/svc/`. `:source` must be `groups:<uuid>`.

- `PUT /api/svc/teams/:source` `{ name, members: [{email, name?, role}], channels: [{key, name, topic?}] }`
  makes the workspace, its members and one public channel per key exactly this (idempotent).
  People who leave the team leave every channel in it; unlisted channel keys are kept.
- `GET /api/svc/teams/:source/activity?limit=10` latest top-level messages across the team channels.
- `POST /api/svc/teams/:source/messages` `{ channelKey, email, body }` posts as that channel member.
- `DELETE /api/svc/teams/:source` removes everyone from the workspace; messages stay.

## Planner boards in channels

`server/planner.js` connects Planner boards to channels (channel menu, "Planner boards"). Chat
calls Planner as the signed-in person, with the gateway headers and `PROXY_SHARED_SECRET`, so
Planner's own board access applies.

- Updates on a connected board are posted by the Planner app user. Everyone in the channel sees them.
- A reply in a card's thread becomes a comment on that card by the person who wrote it.
- "Create a Planner card" on a message, or `/task <title>`, makes a card that links back to Chat.
- Updates stop, with a notice, when the person who connected the board leaves the channel or loses access to it.

`server/planner-bot.js` answers `@Planner` in channels and threads, and direct messages to Planner. It acts as the
person who asked, so it can only see and change what they can.

- It makes, finds, moves, assigns and completes cards, and hands a card to an agent in the channel. With an AI model set (`CHAT_AI_*` or `AI_*`) it takes plain words; without one, set phrases such as "move LT-12 to Done" still work.
- Cards in messages have Move, Assign, Done and "Ask an agent" buttons.
- Cards from boards that are not connected to the channel are sent to the person who asked, not posted in it.
- People get a direct message when a card is assigned to them or due that day. "alerts off" stops them.

`PLANNER_INTERNAL_URL` (default `http://planner:3600`, or `http://localhost:3600` outside production)
and `PLANNER_POLL_MS` (default 5000) are optional, and so are `PLANNER_ALERT_MS` (default 30000) and `CHAT_TIMEZONE`
(default UTC), which sets when a day's due cards are sent: from 08:00.

## Files

Files shared in a channel are kept in Drive (`server/files.js`). A channel gets its own Drive library with its first
file, and the library's members follow the channel's. Pictures, video and audio play in the message. Opening one
through Chat needs channel membership. Files can be up to `CHAT_MAX_FILE_MB` (default 250). `DRIVE_INTERNAL_URL` is
where Chat reaches Drive (default `http://drive:3180`).

An agent posts a file by sending it to its webhook address, with `text` and `thread` optional:

```
curl -H 'Content-Type: application/octet-stream' --data-binary @demo.mp4 '<address>?name=demo.mp4&text=First%20cut'
```

## Agents and webhooks in channels

`server/hooks.js` gives a channel named agents (channel menu, "Agents and webhooks"). Each has its own
name and "App" tag, a secret address to post to, and optionally an address Chat sends messages to.

Posting in: `POST https://chat.<domain>/hooks/<secret>` with JSON `{"text": "Hello", "thread": 123}`.
`thread` is optional. The answer is `{"ok": true, "id": 124, "thread": 123}`. Up to 60 posts a minute.

Sending out: Chat posts JSON when someone writes `@Name` or replies in a thread the agent is in, or for
every message if set that way.

```json
{"event": "message", "id": 130, "thread": 123, "to": "Name", "text": "@Name how is the build?", "mentioned": true,
 "author": {"id": 5, "name": "Ada", "app": false}, "channel": {"id": 9, "name": "builds"},
 "history": [{"id": 123, "author": "Name", "text": "Hello"}], "createdAt": "…", "url": "https://chat.…"}
```

- Answer within 30 seconds with `{"text": "All green"}` to reply in the thread, or answer any 2xx and post later with `thread`.
- `X-Synergy-Signature` is `sha256=` and the HMAC-SHA256 of `<X-Synergy-Timestamp>.<raw body>` with the signing secret. Reject old timestamps. Retries keep the same `X-Synergy-Delivery`.
- Agents hear each other only when named, and stop after 20 agent messages in a row in a channel until a person writes (`CHAT_WEBHOOK_AGENT_TURNS`).
- Connection failures, 429 and 5xx are retried three times. After 20 failed messages in a row sending stops, with a notice in the channel.
- Only public `https` addresses are called and redirects aren't followed. `CHAT_WEBHOOK_ALLOW_HOSTS` (comma-separated host names) allows particular internal hosts.
- An agent stops when the person who added it leaves the channel. Data loss prevention rules apply both ways.

For other suite apps, start a flow in Flow with its webhook trigger and add "Use any Synergy app".

## Production

Deployed with the rest of the suite; see `deploy/README.md` at the repository root.
