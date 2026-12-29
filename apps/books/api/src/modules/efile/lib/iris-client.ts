import { createPublicKey, createSign, randomUUID, X509Certificate, createHash } from 'node:crypto';

export type IrisMode = 'test' | 'production';

const HOST: Record<IrisMode, string> = { test: 'https://api.alt.www4.irs.gov', production: 'https://api.www4.irs.gov' };

const TOKEN_PATH = '/auth/oauth/v2/token';
const BASE = '/IRIntakeAcceptanceA2A/1.0';

export const irisUrls = (mode: IrisMode): { token: string; submit: string; status: string } => ({
  token: `${HOST[mode]}${TOKEN_PATH}`,
  submit: `${HOST[mode]}${BASE}/irisa2a/v1/${mode === 'test' ? 'intakeacceptance' : 'intake-acceptance'}`,
  status: `${HOST[mode]}${BASE}/iris/transstatusorack`,
});

const b64url = (data: Buffer | string): string => Buffer.from(data).toString('base64url');

export function publicKeySet(certificatePem: string, kid: string): { keys: Record<string, unknown>[] } {
  const cert = new X509Certificate(certificatePem);
  if (cert.issuer === cert.subject) throw new Error('The IRS does not accept a self-signed certificate.');
  if (new Date(cert.validTo).getTime() <= Date.now()) throw new Error('The certificate has expired.');
  return { keys: [describeKey(cert, kid)] };
}

export function describeKey(cert: X509Certificate, kid: string): Record<string, unknown> {
  const jwk = createPublicKey(cert.publicKey.export({ type: 'spki', format: 'pem' })).export({ format: 'jwk' });
  if (jwk.kty !== 'RSA') throw new Error('The IRS needs an RSA key.');
  return {
    kty: 'RSA',
    use: 'sig',
    kid,
    n: jwk.n,
    e: jwk.e,
    x5t: createHash('sha1').update(cert.raw).digest('base64url'),
    x5c: [cert.raw.toString('base64')],
  };
}

export function signedToken(claims: { issuer: string; subject: string; audience: string }, key: { pem: string; kid: string }, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', kid: key.kid }));
  const body = b64url(JSON.stringify({ iss: claims.issuer, sub: claims.subject, aud: claims.audience, iat, exp: iat + 900, jti: randomUUID() }));
  const signature = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key.pem).toString('base64url');
  return `${head}.${body}.${signature}`;
}

export const transmissionId = (controlCode: string): string => {
  if (!/^[A-Z0-9]{5}$/.test(controlCode)) throw new Error('An IRIS control code has 5 letters or digits.');
  return `${randomUUID()}:IRIS:${controlCode}::A`;
};

export interface IrisCredentials {
  clientId: string;
  userId: string;
  privateKeyPem: string;
  kid: string;
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export class IrisClient {
  private token: { value: string; until: number } | null = null;
  private readonly urls: ReturnType<typeof irisUrls>;

  constructor(
    readonly mode: IrisMode,
    private readonly credentials: IrisCredentials,
    private readonly send: Fetch = fetch,
  ) {
    this.urls = irisUrls(mode);
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.until > Date.now() + 60_000) return this.token.value;
    const key = { pem: this.credentials.privateKeyPem, kid: this.credentials.kid };
    const issuer = this.credentials.clientId;
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: signedToken({ issuer, subject: this.credentials.userId, audience: this.urls.token }, key),
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: signedToken({ issuer, subject: issuer, audience: this.urls.token }, key),
    });
    const res = await this.send(this.urls.token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    if (!res.ok) throw new Error(`The IRS refused the sign-in (${res.status}).`);
    const reply = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!reply.access_token) throw new Error('The IRS sign-in reply had no token.');
    this.token = { value: reply.access_token, until: Date.now() + (reply.expires_in ?? 900) * 1000 };
    return this.token.value;
  }

  async submit(xml: string): Promise<{ status: number; body: string }> {
    const codes = [...xml.matchAll(/<(?:\w+:)?TestCd>\s*([A-Z])\s*<\/(?:\w+:)?TestCd>/g)].map((m) => m[1]);
    const wanted = this.mode === 'test' ? 'T' : 'P';
    if (codes.length !== 1 || codes[0] !== wanted) throw new Error(`The file is not marked for the ${this.mode} system.`);
    if (Buffer.byteLength(xml) > 100 * 1024 * 1024) throw new Error('The file is larger than the 100 MB the IRS takes.');
    const form = new FormData();
    form.append('file', new Blob([xml], { type: 'text/xml' }), 'transmission.xml');
    const res = await this.send(this.urls.submit, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.accessToken()}`, Accept: 'application/xml' },
      body: form,
    });
    return { status: res.status, body: await res.text() };
  }

  async status(requestXml: string): Promise<{ status: number; body: string }> {
    const res = await this.send(this.urls.status, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.accessToken()}`, 'Content-Type': 'application/xml', Accept: 'application/xml' },
      body: requestXml,
    });
    return { status: res.status, body: await res.text() };
  }
}
