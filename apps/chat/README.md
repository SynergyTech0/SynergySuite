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

## Everyday tools

- Group messages with up to 9 people. Anyone in the workspace can be added when it is started.
- Star or mute a conversation, or be told about every message, from its menu. Other people don't see these choices.
- A message's ⋯ menu pins it, saves it for later, sets a reminder or marks the conversation unread from there.
- The clock beside Send schedules a message. It is checked again when it goes out, so it fails, with the reason in Later, if the
  sender has left, the channel is archived or a data loss prevention rule stops it.
- People have a status and do-not-disturb hours. Reminders still arrive during do not disturb.
- Browser notifications need Chat open in a tab.
- Teams such as `@sales` and custom emoji such as `:logo:` belong to a workspace. Emoji are PNG, JPEG, GIF or WebP up to 128 KB.
- Search takes `from:`, `in:`, `has:file|link|pin`, `before:`, `after:` and `on:` with dates as `2027-01-31` (UTC).
- The person who created a channel can archive it. It can then be read but not changed, and its apps and webhooks stop posting.

`CHAT_TIMER_MS` (default 10000) is how often reminders and scheduled messages are checked.

## Channel templates

**Create a channel** can start from a template: client project, incident, product launch, team or customer support, or
one your workspace has saved. The channel opens with its canvas filled in, a Planner board connected, its apps added and
the people you choose (`server/templates.js`, `server/template-list.js`). Everything is made as the person creating the
channel, so a part they aren't allowed to make is reported and the channel is still created.

- **Save as a template** in a channel's menu copies its canvas, board lists, apps and people, but no messages or cards.
  The canvas text can be changed before saving, and everyone in the workspace can read it once saved.
- Only the person who made a template, or the workspace's owner, can change or delete it.
- `{{channel}}`, `{{owner}}` and `{{date}}` in the canvas and the starting cards are filled in when the channel is made.

Agents and scripts use `GET /api/templates?ws=` and `POST /api/channels` with `template` (and optionally `parts` and
`memberIds`).

## Canvas

Every channel and direct message has a **Canvas** tab: one shared page for notes, checklists, tables and links that
everyone there edits together. It is a page in Loop (`server/canvas.js`), made the first time someone opens it, and only
the people in the conversation can open it; access follows as people join and leave. The person who created a channel can
keep changes to themself, and the canvas of an archived channel is read only.

- Type `@` and a name to mention someone. They get a message in the conversation that links to the canvas.
- Select text and choose the comment button to start a thread about it. The text stays highlighted and opens the thread.
- The clock shows earlier versions, which can be restored.

Agents and scripts read and change it as Markdown: `GET` and `POST /api/channels/:id/canvas/content`, or the webhook
address with `/canvas` added. A change is any of `add` (with `under` to put it below a heading), `replace` and `with` for
the part under a heading, and `check` and `uncheck` for checklist items. A webhook without an address of its own can only
`add`. Data loss prevention rules apply to these changes, not to what people type on the page itself.

Loop is reached at `LOOP_INTERNAL_URL` and `LOOP_COLLAB_INTERNAL_URL`, which default to the Docker service names.
`/api/svc/*` on both apps must stay blocked at the gateway.

## Huddles

The headphones in a conversation start a huddle in SynergyMeet beside it, or join the one already going; a
conversation has one at a time. Its message shows who is there, and who was there and how long it lasted once it
ends. Direct messages ring; in a channel, people in the conversation can be invited from the message. **Huddles**
in the sidebar lists the live and recent ones. Only people in the conversation can join. Anyone in the huddle can
draw on a shared screen, and the huddle's chat is its message's thread.

Meet asks Chat who may join and reports who is there (`server/huddles.js`), on the internal network with
`x-proxy-auth-secret`, like the team routes below:

- `POST /api/svc/huddles/access` `{ room, email }` says whether that person may join.
- `POST /api/svc/huddles/present` `{ rooms: [{ name, people }] }` updates who is there and answers with anyone to
  remove. A huddle ends 20 seconds after the last person leaves, or after 2 minutes if nobody joins.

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

## Suite apps in channels

`server/apps.js` and `server/app-sources.js` add Desk, CRM, Calendar and Status to a channel (channel menu, "Add an app").
Chat calls each app as the signed-in person, like Planner above, so each app's own access applies.

- Updates come from what the person who added the app can see, and everyone in the channel sees them. They stop, with a
  notice, when that person leaves the channel or loses access. Desk can only be added by an agent who sees every ticket.
- A new ticket can be answered, assigned or closed from its message, and a lead or deal moved on. Each person sees and does
  only what the app lets them. A Desk reply is a staff note unless "Email" is chosen.
- `@Desk printer`, `@CRM Acme`, `@Calendar tomorrow` and `@Status` answer in a thread, where the app has been added.
  Desk, CRM and Status use the access of the person who asked. Calendar shows the calendars added to the channel.

`server/github.js` adds GitHub in the same menu. It makes an address and a secret for a repository's or organization's
webhook settings, and GitHub posts to it directly, so no GitHub account is connected.

- Every event must carry a valid signature made with that secret. A repeated delivery is posted once.
- News about a pull request or issue goes in the thread of its first message. Names such as `@channel` in GitHub text call nobody.
- Everyone in the channel sees the updates, including from private repositories. They stop when the person who added GitHub leaves.

`DESK_INTERNAL_URL`, `CRM_INTERNAL_URL`, `CALENDAR_INTERNAL_URL` and `STATUS_INTERNAL_URL` default to `http://<app>:<port>`.
`APPS_POLL_MS` (default 5000) scales how often apps are checked. `CHAT_TIMEZONE` also sets the morning list's and reminders' times.

## AI help

`server/ai.js` sums up what someone missed in a conversation, sums up a thread, and answers questions from past messages.
It uses the suite's AI model (admin console, `AI_*`, or `CHAT_AI_*` for Chat alone). With no model set, it isn't shown.

- Message text goes to that model's server only when someone asks. It reads only conversations the person asking is in,
  and only they see the result. Every item links to the messages it came from; items without one are dropped.
- With data loss prevention rules on, a message that may not leave the organization isn't sent, and the result says how many were left out.
- Each person can ask 12 times a minute.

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
