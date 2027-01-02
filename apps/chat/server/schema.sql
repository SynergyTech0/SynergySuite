-- SynergyChat schema (idempotent)
CREATE TABLE IF NOT EXISTS users (
    id          BIGSERIAL PRIMARY KEY,
    email       TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    color       TEXT NOT NULL DEFAULT '#5b6af0',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS channels (
    id          BIGSERIAL PRIMARY KEY,
    kind        TEXT NOT NULL CHECK (kind IN ('public','private','dm')),
    name        TEXT,                -- null for DMs
    topic       TEXT NOT NULL DEFAULT '',
    dm_key      TEXT UNIQUE,         -- "minUserId:maxUserId" for DMs
    created_by  BIGINT REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS channels_name_uq ON channels (lower(name)) WHERE kind <> 'dm';

CREATE TABLE IF NOT EXISTS channel_members (
    channel_id  BIGINT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_read_msg BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX IF NOT EXISTS channel_members_user_idx ON channel_members (user_id);

CREATE TABLE IF NOT EXISTS messages (
    id          BIGSERIAL PRIMARY KEY,
    channel_id  BIGINT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id),
    parent_id   BIGINT REFERENCES messages(id) ON DELETE CASCADE,
    body        TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    edited_at   TIMESTAMPTZ,
    deleted_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS messages_channel_idx ON messages (channel_id, id DESC);
CREATE INDEX IF NOT EXISTS messages_parent_idx ON messages (parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS reactions (
    message_id  BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji       TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (message_id, user_id, emoji)
);

-- ===== Workspaces (multi-workspace, Slack-style) =====
CREATE TABLE IF NOT EXISTS workspaces (
    id          BIGSERIAL PRIMARY KEY,
    name        TEXT NOT NULL,
    slug        TEXT NOT NULL UNIQUE,
    created_by  BIGINT REFERENCES users(id),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workspace_members (
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX IF NOT EXISTS workspace_members_user_idx ON workspace_members (user_id);

-- Channels belong to a workspace.
ALTER TABLE channels ADD COLUMN IF NOT EXISTS workspace_id BIGINT REFERENCES workspaces(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS channels_workspace_idx ON channels (workspace_id);

-- Channel-name uniqueness is now PER workspace (was global). Drop the old
-- global index and add a workspace-scoped one under a new name.
DROP INDEX IF EXISTS channels_name_uq;
CREATE UNIQUE INDEX IF NOT EXISTS channels_name_wsuq ON channels (workspace_id, lower(name)) WHERE kind <> 'dm';

-- DM uniqueness is now per workspace too (was a global column UNIQUE on dm_key).
ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_dm_key_key;
CREATE UNIQUE INDEX IF NOT EXISTS channels_dm_key_wsuq ON channels (workspace_id, dm_key) WHERE kind = 'dm';

-- Legal hold: a held sender's deleted message keeps its text here, never shown by the
-- normal API (MSG_COLS leaves it out) but still found by compliance search.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS held_body TEXT;

-- Legal hold: what a held sender's edit replaced. Never read by the normal API; returned
-- by compliance search and export as the message's previous versions.
CREATE TABLE IF NOT EXISTS message_held_versions (
    id          BIGSERIAL PRIMARY KEY,
    message_id  BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    body        TEXT NOT NULL,
    replaced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS message_held_versions_msg_idx ON message_held_versions (message_id, id);

-- Team workspaces pushed by the Groups app: one workspace per group ("groups:<uuid>"), and one
-- channel per team channel key inside it. Both null for everything people create themselves.
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS source TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS workspaces_source_uq ON workspaces (source) WHERE source IS NOT NULL;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS source_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS channels_source_key_uq ON channels (workspace_id, source_key) WHERE source_key IS NOT NULL;

-- Planner boards connected to channels. The Planner app's own posts come from an is_app user.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_app BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS planner_links (
    id          BIGSERIAL PRIMARY KEY,
    channel_id  BIGINT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    board_id    TEXT NOT NULL,
    board_title TEXT NOT NULL,
    events      TEXT[] NOT NULL,
    linked_by   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject     TEXT NOT NULL,
    since       TIMESTAMPTZ NOT NULL,
    seen        TEXT[] NOT NULL DEFAULT '{}',
    paused      BOOLEAN NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (channel_id, board_id)
);
CREATE TABLE IF NOT EXISTS planner_cards (
    message_id  BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    board_id    TEXT NOT NULL,
    card_id     TEXT NOT NULL,
    card_key    TEXT,
    created     BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS planner_cards_card_idx ON planner_cards (card_id);
CREATE TABLE IF NOT EXISTS planner_comments (
    message_id  BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    comment_id  TEXT NOT NULL UNIQUE
);

-- Agents and webhooks: each one is an is_app user that belongs to one channel.
CREATE TABLE IF NOT EXISTS channel_hooks (
    id          BIGSERIAL PRIMARY KEY,
    channel_id  BIGINT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    token_hash  TEXT NOT NULL UNIQUE,
    out_url     TEXT,
    out_on      TEXT NOT NULL DEFAULT 'mention' CHECK (out_on IN ('mention','all')),
    out_secret  TEXT NOT NULL,
    out_auth    TEXT,
    created_by  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    failures    INT NOT NULL DEFAULT 0,
    paused      BOOLEAN NOT NULL DEFAULT false,
    last_at     TIMESTAMPTZ,
    last_error  TEXT
);
CREATE INDEX IF NOT EXISTS channel_hooks_channel_idx ON channel_hooks (channel_id);

ALTER TABLE channels ADD COLUMN IF NOT EXISTS drive_library TEXT;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS drive_synced TEXT;

ALTER TABLE channels ADD COLUMN IF NOT EXISTS canvas_url TEXT;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS canvas_synced TEXT;
ALTER TABLE channels ADD COLUMN IF NOT EXISTS canvas_edit TEXT;

CREATE TABLE IF NOT EXISTS channel_templates (
    id           BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    created_by   BIGINT REFERENCES users(id) ON DELETE SET NULL,
    name         TEXT NOT NULL,
    about        TEXT NOT NULL DEFAULT '',
    icon         TEXT NOT NULL DEFAULT '',
    spec         TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS channel_templates_ws_idx ON channel_templates (workspace_id);

CREATE TABLE IF NOT EXISTS planner_replies (
    message_id  BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    asks        BOOLEAN NOT NULL
);
CREATE TABLE IF NOT EXISTS planner_prefs (
    user_id     BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    alerts      BOOLEAN NOT NULL
);
CREATE TABLE IF NOT EXISTS planner_alerts (
    key         TEXT PRIMARY KEY,
    user_id     BIGINT REFERENCES users(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Suite apps added to channels ("Add an app"): what each has already told the channel, and which item a post is about.
CREATE TABLE IF NOT EXISTS app_links (
    id          BIGSERIAL PRIMARY KEY,
    channel_id  BIGINT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    app         TEXT NOT NULL,
    target      TEXT NOT NULL DEFAULT '',
    target_name TEXT NOT NULL DEFAULT '',
    events      TEXT[] NOT NULL,
    options     JSONB NOT NULL DEFAULT '{}',
    linked_by   BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject     TEXT NOT NULL,
    state       JSONB NOT NULL DEFAULT '{}',
    since       TIMESTAMPTZ NOT NULL,
    paused      BOOLEAN NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (channel_id, app, target)
);
CREATE TABLE IF NOT EXISTS app_items (
    message_id  BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    app         TEXT NOT NULL,
    kind        TEXT NOT NULL,
    item_id     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS app_items_item_idx ON app_items (app, kind, item_id);
CREATE TABLE IF NOT EXISTS github_hooks (
    link_id     BIGINT PRIMARY KEY REFERENCES app_links(id) ON DELETE CASCADE,
    token_hash  TEXT NOT NULL UNIQUE,
    secret      TEXT NOT NULL
);

ALTER TABLE channels ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
ALTER TABLE channel_members ADD COLUMN IF NOT EXISTS notify TEXT NOT NULL DEFAULT 'mentions';
ALTER TABLE channel_members ADD COLUMN IF NOT EXISTS starred BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_emoji TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_text TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS status_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS dnd_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS dnd_from INT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS dnd_to INT;
CREATE TABLE IF NOT EXISTS pins (
    message_id  BIGINT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    channel_id  BIGINT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pins_channel_idx ON pins (channel_id);
CREATE TABLE IF NOT EXISTS saved_messages (
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id  BIGINT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, message_id)
);
CREATE TABLE IF NOT EXISTS reminders (
    id          BIGSERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id  BIGINT REFERENCES messages(id) ON DELETE CASCADE,
    note        TEXT NOT NULL DEFAULT '',
    due_at      TIMESTAMPTZ NOT NULL,
    sent_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reminders_user_idx ON reminders (user_id);
CREATE TABLE IF NOT EXISTS scheduled_messages (
    id          BIGSERIAL PRIMARY KEY,
    channel_id  BIGINT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    parent_id   BIGINT REFERENCES messages(id) ON DELETE CASCADE,
    subject     TEXT NOT NULL,
    body        TEXT NOT NULL,
    reason      TEXT,
    send_at     TIMESTAMPTZ NOT NULL,
    state       TEXT NOT NULL DEFAULT 'waiting',
    problem     TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scheduled_messages_user_idx ON scheduled_messages (user_id);
CREATE TABLE IF NOT EXISTS mention_groups (
    id           BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    handle       TEXT NOT NULL,
    name         TEXT NOT NULL,
    created_by   BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, handle)
);
CREATE TABLE IF NOT EXISTS mention_group_members (
    group_id    BIGINT NOT NULL REFERENCES mention_groups(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (group_id, user_id)
);
CREATE TABLE IF NOT EXISTS custom_emoji (
    id           BIGSERIAL PRIMARY KEY,
    workspace_id BIGINT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    type         TEXT NOT NULL,
    data         TEXT NOT NULL,
    created_by   BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (workspace_id, name)
);
CREATE TABLE IF NOT EXISTS huddles (
    id          BIGSERIAL PRIMARY KEY,
    channel_id  BIGINT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    room        TEXT NOT NULL UNIQUE,
    message_id  BIGINT REFERENCES messages(id) ON DELETE SET NULL,
    started_by  BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    empty_since TIMESTAMPTZ DEFAULT now(),
    ended_at    TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS huddles_live_uq ON huddles (channel_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS huddles_message_idx ON huddles (message_id);
CREATE TABLE IF NOT EXISTS huddle_people (
    huddle_id   BIGINT NOT NULL REFERENCES huddles(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    left_at     TIMESTAMPTZ,
    PRIMARY KEY (huddle_id, user_id)
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_guest BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS guest_email TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS guest_by BIGINT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS guest_joined_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS users_guest_uq ON users (guest_by, guest_email) WHERE is_guest;
CREATE TABLE IF NOT EXISTS guest_channels (
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id  BIGINT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    expires_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, channel_id)
);
CREATE INDEX IF NOT EXISTS guest_channels_channel_idx ON guest_channels (channel_id);
CREATE TABLE IF NOT EXISTS guest_keys (
    hash        TEXT PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS guest_keys_user_idx ON guest_keys (user_id);
