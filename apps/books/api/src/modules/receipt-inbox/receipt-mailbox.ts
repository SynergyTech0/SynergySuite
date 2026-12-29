export type MailboxConfig = {
  company: string;
  mailbox: string;
  tenantId: string;
  clientId: string;
  clientSecret: string;
  loginUrl: string;
  graphUrl: string;
};

export type MailFile = { fileName: string; mimeType: string; data: Buffer };

export type MailboxMessage = {
  id: string;
  messageId: string;
  from: string;
  fromName: string;
  subject: string;
  text: string;
  receivedAt: Date;
  files: MailFile[];
  skipped: string[];
};

type GraphMessage = {
  id: string;
  internetMessageId?: string;
  subject?: string;
  from?: { emailAddress?: { address?: string; name?: string } };
  receivedDateTime: string;
  hasAttachments?: boolean;
  body?: { content?: string };
};
type GraphAttachment = { '@odata.type'?: string; id: string; name?: string; contentType?: string; size?: number; isInline?: boolean };

export const FILE_LIMIT = 5 * 1024 * 1024;
const MAX_FILES = 6;
const MAX_MESSAGES = 5000;

export function mailboxConfig(env: NodeJS.ProcessEnv = process.env): MailboxConfig | null {
  const config = {
    company: env.BOOKS_RECEIPTS_COMPANY?.trim() ?? '',
    mailbox: env.BOOKS_RECEIPTS_MAILBOX?.trim() ?? '',
    tenantId: env.BOOKS_RECEIPTS_TENANT_ID?.trim() ?? '',
    clientId: env.BOOKS_RECEIPTS_CLIENT_ID?.trim() ?? '',
    clientSecret: env.BOOKS_RECEIPTS_CLIENT_SECRET?.trim() ?? '',
    loginUrl: (env.M365_LOGIN_URL || 'https://login.microsoftonline.com').replace(/\/+$/, ''),
    graphUrl: (env.M365_GRAPH_URL || 'https://graph.microsoft.com/v1.0').replace(/\/+$/, ''),
  };
  return config.company && config.mailbox && config.tenantId && config.clientId && config.clientSecret ? config : null;
}

export function fileType(data: Buffer): string | null {
  const start = data.subarray(0, 12);
  if (start.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (start[0] === 0xff && start[1] === 0xd8 && start[2] === 0xff) return 'image/jpeg';
  if (start.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (start.subarray(0, 4).toString('latin1') === 'RIFF' && start.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (start.subarray(4, 8).toString('latin1') === 'ftyp' && /^(?:heic|heix|mif1|heif)/.test(start.subarray(8, 12).toString('latin1'))) return 'image/heic';
  return null;
}

export class MailboxError extends Error {}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class ReceiptMailbox {
  private token = '';
  private expires = 0;

  constructor(
    private readonly config: MailboxConfig,
    private readonly http: typeof fetch = fetch,
    private readonly sleep: (ms: number) => Promise<unknown> = wait,
  ) {}

  async *since(from: Date, wanted: (mail: { from: string; subject: string }) => boolean = () => true): AsyncGenerator<MailboxMessage> {
    const query = new URLSearchParams({
      $filter: `receivedDateTime ge ${from.toISOString()}`,
      $orderby: 'receivedDateTime asc',
      $select: 'id,internetMessageId,subject,from,receivedDateTime,hasAttachments',
      $top: '100',
    });
    let next: string | undefined = `${this.box()}/mailFolders/inbox/messages?${query}`;
    for (let read = 0; next && read < MAX_MESSAGES; ) {
      const page = (await (await this.get(next)).json()) as { value?: GraphMessage[]; '@odata.nextLink'?: string };
      for (const m of page.value ?? []) {
        read++;
        const from = (m.from?.emailAddress?.address ?? '').toLowerCase();
        if (!wanted({ from, subject: m.subject ?? '' })) continue;
        const full = (await (await this.get(`${this.box()}/messages/${encodeURIComponent(m.id)}?$select=body`)).json()) as GraphMessage;
        const { files, skipped } = m.hasAttachments ? await this.files(m.id) : { files: [], skipped: [] };
        yield {
          id: m.id,
          messageId: m.internetMessageId || m.id,
          from,
          fromName: m.from?.emailAddress?.name ?? '',
          subject: m.subject ?? '',
          text: full.body?.content ?? '',
          receivedAt: new Date(m.receivedDateTime),
          files,
          skipped,
        };
      }
      next = page['@odata.nextLink'];
    }
  }

  private async files(messageId: string) {
    const base = `${this.box()}/messages/${encodeURIComponent(messageId)}/attachments`;
    const list = (await (await this.get(`${base}?$select=id,name,contentType,size,isInline`)).json()) as { value?: GraphAttachment[] };
    const files: MailFile[] = [];
    const skipped: string[] = [];
    for (const a of list.value ?? []) {
      if (a.isInline) continue;
      const fileName = (a.name || 'attachment').slice(0, 200);
      if (a['@odata.type'] && !a['@odata.type'].endsWith('fileAttachment')) skipped.push(fileName);
      else if ((a.size ?? 0) > FILE_LIMIT || files.length >= MAX_FILES) skipped.push(fileName);
      else {
        const data = Buffer.from(await (await this.get(`${base}/${encodeURIComponent(a.id)}/$value`)).arrayBuffer());
        const mimeType = fileType(data);
        if (mimeType && data.length <= FILE_LIMIT) files.push({ fileName, mimeType, data });
        else skipped.push(fileName);
      }
    }
    return { files, skipped };
  }

  private box() {
    return `${this.config.graphUrl}/users/${encodeURIComponent(this.config.mailbox)}`;
  }

  private async signIn() {
    if (this.token && Date.now() < this.expires) return this.token;
    const res = await this.http(`${this.config.loginUrl}/${encodeURIComponent(this.config.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        scope: `${new URL(this.config.graphUrl).origin}/.default`,
        grant_type: 'client_credentials',
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!res.ok || !body?.access_token) throw new MailboxError('Microsoft refused the receipts mailbox sign-in. Check the client ID and secret.');
    this.token = body.access_token;
    this.expires = Date.now() + Math.max(60, (body.expires_in ?? 3600) - 120) * 1000;
    return this.token;
  }

  private async get(url: string): Promise<Response> {
    if (new URL(url).origin !== new URL(this.config.graphUrl).origin) throw new MailboxError('The mailbox sent a link to another host');
    for (let attempt = 0; ; attempt++) {
      const res = await this.http(url, {
        headers: { Authorization: `Bearer ${await this.signIn()}`, Prefer: 'outlook.body-content-type="text"' },
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      });
      if (res.ok) return res;
      await res.arrayBuffer().catch(() => undefined);
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        await this.sleep(Math.min(60, Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000);
        continue;
      }
      if (res.status === 401 && attempt === 0) {
        this.token = '';
        continue;
      }
      if (res.status === 403) throw new MailboxError('Books is not allowed to read the receipts mailbox yet');
      if (res.status === 404) throw new MailboxError('The receipts mailbox was not found');
      throw new MailboxError(`The receipts mailbox answered ${res.status}`);
    }
  }
}
