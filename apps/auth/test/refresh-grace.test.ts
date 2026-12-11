import { afterAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';

/*
 * Refresh-token rotation against a real database (TEST_DATABASE_URL, skipped without it).
 * The gateway refreshes on whichever of a browser's parallel requests sees the expired access
 * token first, so the same refresh token often arrives several times within a second. Those
 * must all get the same successor and keep the sign-in alive; a replay after the grace window
 * is still treated as theft and revokes the whole family.
 */
const setEnv = (k: string, v: string) => { process.env[k] = v; };
const url = process.env.TEST_DATABASE_URL;
if (url) setEnv('DATABASE_URL', url);
setEnv('SA_ENCRYPTION_KEY', randomBytes(32).toString('hex'));

describe.skipIf(!url)('refresh token reuse grace window', async () => {
  const { q, pool } = await import('../lib/db');
  const oauth = await import('../lib/oauth');
  const clientId = `grace-test-${randomBytes(4).toString('hex')}`;
  const userId = 900000 + Math.floor(Math.random() * 99999);

  const issue = () => oauth.issueRefreshToken({ userId, clientId, scope: 'openid email', sessionSid: null });
  const row = async (token: string) =>
    (await q<{ revoked: string | number; rotated: string | number; family_id: string }>(
      `SELECT revoked, rotated, family_id FROM sa_refresh_tokens WHERE token_hash = $1::text`, [oauth.sha256hex(token)],
    ))[0];

  afterAll(async () => {
    await q(`DELETE FROM sa_refresh_tokens WHERE client_id = $1::text`, [clientId]);
    await pool().end();
  });

  it('rotates once and hands every parallel caller the same successor', async () => {
    const t0 = await issue();
    const results = await Promise.all(Array.from({ length: 6 }, () => oauth.rotateRefreshToken(t0, clientId)));
    expect(results.every((r) => r.ok)).toBe(true);
    const successors = new Set(results.map((r) => r.newToken));
    expect(successors.size).toBe(1);
    const t1 = [...successors][0]!;
    expect(t1).not.toBe(t0);
    expect(Number((await row(t0)).rotated)).toBe(1);
    expect(Number((await row(t1)).revoked)).toBe(0);
    // The successor works on its own and rotates normally.
    const next = await oauth.rotateRefreshToken(t1, clientId);
    expect(next.ok).toBe(true);
    expect(next.newToken).not.toBe(t1);
  });

  it('accepts a sequential replay inside the window', async () => {
    const t0 = await issue();
    const a = await oauth.rotateRefreshToken(t0, clientId);
    const b = await oauth.rotateRefreshToken(t0, clientId);
    expect(a.ok && b.ok).toBe(true);
    expect(b.newToken).toBe(a.newToken);
  });

  it('revokes the family on a replay after the window', async () => {
    const t0 = await issue();
    const a = await oauth.rotateRefreshToken(t0, clientId);
    expect(a.ok).toBe(true);
    await q(`UPDATE sa_refresh_tokens SET rotated_ms = $2::bigint WHERE token_hash = $1::text`,
      [oauth.sha256hex(t0), Date.now() - oauth.REFRESH_REUSE_GRACE_MS - 1000]);
    const late = await oauth.rotateRefreshToken(t0, clientId);
    expect(late).toEqual({ ok: false, error: 'reused' });
    expect(Number((await row(a.newToken!)).revoked)).toBe(1);
    expect((await oauth.rotateRefreshToken(a.newToken!, clientId)).ok).toBe(false);
  });

  it('refuses a replay once the family is revoked, even inside the window', async () => {
    const t0 = await issue();
    const a = await oauth.rotateRefreshToken(t0, clientId);
    await oauth.revokeFamily((await row(t0)).family_id);
    expect((await oauth.rotateRefreshToken(t0, clientId)).ok).toBe(false);
    expect((await oauth.rotateRefreshToken(a.newToken!, clientId)).ok).toBe(false);
  });

  it('refuses a token for another client', async () => {
    const t0 = await issue();
    expect(await oauth.rotateRefreshToken(t0, 'some-other-client')).toEqual({ ok: false, error: 'invalid' });
  });
});
