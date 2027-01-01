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

`PLANNER_INTERNAL_URL` (default `http://planner:3600`, or `http://localhost:3600` outside production)
and `PLANNER_POLL_MS` (default 5000) are optional.

## Production

Deployed with the rest of the suite; see `deploy/README.md` at the repository root.
