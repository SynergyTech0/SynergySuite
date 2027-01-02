import { createDb, type Db } from "@synergy/db";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS people (
  email       TEXT PRIMARY KEY,
  slug        TEXT UNIQUE,
  page_title  TEXT NOT NULL DEFAULT '',
  page_intro  TEXT NOT NULL DEFAULT '',
  page_on     BOOLEAN NOT NULL DEFAULT false,
  voice       TEXT NOT NULL DEFAULT '',
  ai_provider TEXT NOT NULL DEFAULT '',
  ai_model    TEXT NOT NULL DEFAULT '',
  ai_key      TEXT
);
CREATE TABLE IF NOT EXISTS platform_apps (
  platform      TEXT PRIMARY KEY,
  client_id     TEXT NOT NULL,
  client_secret TEXT NOT NULL,
  reviewed      BOOLEAN NOT NULL DEFAULT false,
  updated_by    TEXT NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_states (
  state      TEXT PRIMARY KEY,
  owner      TEXT NOT NULL,
  platform   TEXT NOT NULL,
  verifier   TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner         TEXT NOT NULL,
  platform      TEXT NOT NULL,
  external_id   TEXT NOT NULL,
  handle        TEXT NOT NULL DEFAULT '',
  access_token  TEXT,
  refresh_token TEXT,
  expires_at    TIMESTAMPTZ,
  error         TEXT,
  connected     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (owner, platform, external_id)
);
CREATE TABLE IF NOT EXISTS media (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner      TEXT NOT NULL,
  name       TEXT NOT NULL,
  state      TEXT NOT NULL DEFAULT 'uploading',
  bytes      BIGINT NOT NULL DEFAULT 0,
  seconds    DOUBLE PRECISION NOT NULL DEFAULT 0,
  width      INT NOT NULL DEFAULT 0,
  height     INT NOT NULL DEFAULT 0,
  error      TEXT,
  gone       BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS links (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner      TEXT NOT NULL,
  name       TEXT NOT NULL,
  url        TEXT NOT NULL,
  counted    BOOLEAN NOT NULL DEFAULT true,
  on_page    BOOLEAN NOT NULL DEFAULT true,
  removed    BOOLEAN NOT NULL DEFAULT false,
  page_code  TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS links_owner_idx ON links (owner, created_at);
CREATE TABLE IF NOT EXISTS posts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner        TEXT NOT NULL,
  media_id     UUID NOT NULL REFERENCES media(id),
  link_id      UUID REFERENCES links(id) ON DELETE SET NULL,
  brief        TEXT NOT NULL DEFAULT '',
  ad           BOOLEAN NOT NULL DEFAULT false,
  state        TEXT NOT NULL DEFAULT 'draft',
  version      INT NOT NULL DEFAULT 1,
  scheduled_at TIMESTAMPTZ,
  approved_at  TIMESTAMPTZ,
  prepared_by  TEXT NOT NULL DEFAULT '',
  suggested_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS posts_owner_idx ON posts (owner, created_at);
CREATE TABLE IF NOT EXISTS targets (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id      UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  account_id   UUID NOT NULL REFERENCES accounts(id),
  platform     TEXT NOT NULL,
  code         TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL DEFAULT '',
  caption      TEXT NOT NULL DEFAULT '',
  options      TEXT NOT NULL DEFAULT '{}',
  state        TEXT NOT NULL DEFAULT 'draft',
  step_ref     TEXT,
  remote_id    TEXT,
  remote_url   TEXT,
  note         TEXT,
  tries        INT NOT NULL DEFAULT 0,
  next_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease        TEXT,
  lease_until  TIMESTAMPTZ,
  posted_at    TIMESTAMPTZ,
  measured_at  TIMESTAMPTZ,
  UNIQUE (post_id, account_id)
);
CREATE INDEX IF NOT EXISTS targets_due_idx ON targets (state, next_at);
CREATE TABLE IF NOT EXISTS clicks (
  code  TEXT NOT NULL,
  day   DATE NOT NULL,
  n     INT NOT NULL DEFAULT 0,
  bots  INT NOT NULL DEFAULT 0,
  PRIMARY KEY (code, day)
);
CREATE TABLE IF NOT EXISTS metrics (
  target_id UUID NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
  day       DATE NOT NULL,
  views     BIGINT,
  likes     BIGINT,
  comments  BIGINT,
  shares    BIGINT,
  PRIMARY KEY (target_id, day)
);
CREATE TABLE IF NOT EXISTS ai_clients (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  redirects  TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ai_apps (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner        TEXT NOT NULL,
  client_id    TEXT NOT NULL,
  name         TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  connected_at TIMESTAMPTZ,
  last_used    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ai_apps_owner_idx ON ai_apps (owner);
CREATE TABLE IF NOT EXISTS ai_tokens (
  hash       TEXT PRIMARY KEY,
  app_id     UUID NOT NULL REFERENCES ai_apps(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  challenge  TEXT,
  redirect   TEXT,
  used_at    TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_tokens_app_idx ON ai_tokens (app_id);
`;

const g = globalThis as unknown as { __socialDb?: Db; __socialReady?: Promise<void> };

export function db(): Db {
  g.__socialDb ??= createDb({ devUrl: "postgres://postgres@127.0.0.1:5499/social", max: 10 });
  return g.__socialDb;
}

export function ready(): Promise<void> {
  g.__socialReady ??= db().migrate(SCHEMA, "social").catch((e) => {
    g.__socialReady = undefined;
    throw e;
  });
  return g.__socialReady;
}

export async function q<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  await ready();
  return (await db().q(sql, params)).rows as T[];
}
