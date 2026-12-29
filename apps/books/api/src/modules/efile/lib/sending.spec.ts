import { createVerify, generateKeyPairSync } from 'node:crypto';
import { approve, assertCanSend, markAnswered, markSent, prepare } from './filing-steps';
import { IrisClient, irisUrls, signedToken, transmissionId } from './iris-client';

const admin = { userId: 'u1', name: 'Pat Doe', role: 'ADMIN' };
const content = { form: '941', lines: { '12': 100 } };

describe('nothing is filed without approval', () => {
  it('walks draft, ready, approved, sent, accepted', () => {
    const ready = prepare(content, [], 'test');
    const approved = approve(ready, admin, ready.contentHash);
    expect(() => assertCanSend(approved, content, { productionEnabled: false })).not.toThrow();
    const sent = markSent(approved, '2026-R1');
    expect(markAnswered(sent, true).state).toBe('accepted');
  });
  it('refuses to approve with gaps, as a non-admin, or on stale numbers', () => {
    const draft = prepare(content, ['Line 13 is missing.'], 'test');
    expect(() => approve(draft, admin, draft.contentHash)).toThrow('Line 13');
    const ready = prepare(content, [], 'test');
    expect(() => approve(ready, { ...admin, role: 'ACCOUNTANT' }, ready.contentHash)).toThrow('admin');
    expect(() => approve(ready, admin, 'old')).toThrow('changed');
  });
  it('refuses to send unapproved, changed or real filings while turned off', () => {
    const ready = prepare(content, [], 'production');
    expect(() => assertCanSend(ready, content, { productionEnabled: true })).toThrow('approved');
    const approved = approve(ready, admin, ready.contentHash);
    expect(() => assertCanSend(approved, { ...content, lines: { '12': 101 } }, { productionEnabled: true })).toThrow('changed');
    expect(() => assertCanSend(approved, content, { productionEnabled: false })).toThrow('turned off');
  });
  it('needs a receipt to count as sent', () => {
    const ready = prepare(content, [], 'test');
    expect(() => markSent(approve(ready, admin, ready.contentHash), ' ')).toThrow('receipt');
    expect(() => markSent(ready, 'R')).toThrow('approved');
  });
});

describe('IRS connection', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const xml = (code: string): string => `<m><n2:TestCd>${code}</n2:TestCd></m>`;

  it('signs a 15-minute token the IRS can check', () => {
    const now = Date.UTC(2027, 0, 5);
    const [h, b, s] = signedToken({ issuer: 'client', subject: 'user', audience: irisUrls('test').token }, { pem, kid: 'k1' }, now).split('.');
    expect(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(publicKey, Buffer.from(s, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'RS256', kid: 'k1' });
    const claims = JSON.parse(Buffer.from(b, 'base64url').toString());
    expect(claims).toMatchObject({ iss: 'client', sub: 'user', aud: 'https://api.alt.www4.irs.gov/auth/oauth/v2/token' });
    expect(claims.exp - claims.iat).toBe(900);
  });

  it('gets one token, then sends the file to the test system', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = new IrisClient('test', { clientId: 'c', userId: 'u', privateKeyPem: pem, kid: 'k1' }, async (url, init) => {
      calls.push({ url, init });
      return url.endsWith('/token') ? Response.json({ access_token: 'T', expires_in: 900 }) : new Response('<ok/>', { status: 200 });
    });
    expect(await client.submit(xml('T'))).toEqual({ status: 200, body: '<ok/>' });
    await client.status('<q/>');
    expect(calls.map((c) => c.url)).toEqual([irisUrls('test').token, irisUrls('test').submit, irisUrls('test').status]);
    expect((calls[0].init.body as URLSearchParams).get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect((calls[1].init.headers as Record<string, string>).Authorization).toBe('Bearer T');
    expect(await ((calls[1].init.body as FormData).get('file') as Blob).text()).toBe(xml('T'));
  });

  it('will not mix up the test and real systems', async () => {
    const never = async (): Promise<Response> => {
      throw new Error('sent');
    };
    const creds = { clientId: 'c', userId: 'u', privateKeyPem: pem, kid: 'k1' };
    await expect(new IrisClient('test', creds, never).submit(xml('P'))).rejects.toThrow('not marked for the test');
    await expect(new IrisClient('production', creds, never).submit(xml('T'))).rejects.toThrow('not marked for the production');
    await expect(new IrisClient('test', creds, never).submit('<m/>')).rejects.toThrow('not marked');
  });

  it('builds a transmission id', () => {
    expect(transmissionId('DAB12')).toMatch(/^[0-9a-f-]{36}:IRIS:DAB12::A$/);
  });
});
