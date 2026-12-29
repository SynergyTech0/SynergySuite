import { fileType, mailboxConfig, ReceiptMailbox, type MailboxConfig, type MailboxMessage } from './receipt-mailbox';

const config: MailboxConfig = {
  company: 'org1',
  mailbox: 'receipts@company.example',
  tenantId: 't',
  clientId: 'c',
  clientSecret: 's',
  loginUrl: 'https://login.example',
  graphUrl: 'https://graph.example/v1.0',
};
const pdf = Buffer.from('%PDF-1.4 receipt');
const message = (id: string, over = {}) => ({
  id,
  internetMessageId: `<${id}@acme.example>`,
  subject: `Receipt ${id}`,
  from: { emailAddress: { address: 'Billing@Acme.example', name: 'Acme' } },
  receivedDateTime: '2026-12-10T17:04:00Z',
  hasAttachments: false,
  ...over,
});
const body = (): [RegExp, () => Response] => [/messages\/m\d\?\$select=body/, () => Response.json({ body: { content: 'Total $5.00' } })];

function graph(routes: [RegExp, (n: number) => Response][]) {
  const calls: { url: string; method: string; headers: Record<string, string> }[] = [];
  const seen = new Map<RegExp, number>();
  const http = (async (input: string, init: RequestInit = {}) => {
    calls.push({ url: input, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string> });
    if (input.startsWith(config.loginUrl)) return Response.json({ access_token: 'tok', expires_in: 3600 });
    const route = routes.find(([re]) => re.test(decodeURIComponent(input)));
    if (!route) return new Response('', { status: 404 });
    seen.set(route[0], (seen.get(route[0]) ?? 0) + 1);
    return route[1](seen.get(route[0])!);
  }) as unknown as typeof fetch;
  return { http, calls };
}
const all = async (box: ReceiptMailbox) => {
  const out: MailboxMessage[] = [];
  for await (const m of box.since(new Date('2026-12-01T00:00:00Z'))) out.push(m);
  return out;
};

describe('receipts mailbox', () => {
  it('is off until every setting is there', () => {
    expect(mailboxConfig({})).toBe(null);
    expect(mailboxConfig({ BOOKS_RECEIPTS_COMPANY: 'o', BOOKS_RECEIPTS_MAILBOX: 'm' })).toBe(null);
    expect(
      mailboxConfig({
        BOOKS_RECEIPTS_COMPANY: 'o',
        BOOKS_RECEIPTS_MAILBOX: 'm',
        BOOKS_RECEIPTS_TENANT_ID: 't',
        BOOKS_RECEIPTS_CLIENT_ID: 'c',
        BOOKS_RECEIPTS_CLIENT_SECRET: 's',
      }),
    ).toMatchObject({ mailbox: 'm', graphUrl: 'https://graph.microsoft.com/v1.0' });
  });

  it('follows pages, keeps real files and only ever reads', async () => {
    const { http, calls } = graph([
      body(),
      [/attachments\/a1\/\$value/, () => new Response(pdf)],
      [/attachments\/a2\/\$value/, () => new Response('MZ program')],
      [
        /m2\/attachments\?/,
        () =>
          Response.json({
            value: [
              { '@odata.type': '#microsoft.graph.fileAttachment', id: 'a1', name: 'receipt.pdf', size: 16 },
              { '@odata.type': '#microsoft.graph.fileAttachment', id: 'a2', name: 'receipt.pdf.exe', size: 10 },
              { '@odata.type': '#microsoft.graph.fileAttachment', id: 'a3', name: 'logo.png', size: 10, isInline: true },
              { '@odata.type': '#microsoft.graph.fileAttachment', id: 'a4', name: 'huge.pdf', size: 99_000_000 },
              { '@odata.type': '#microsoft.graph.itemAttachment', id: 'a5', name: 'a mail', size: 10 },
            ],
          }),
      ],
      [/page=2/, () => Response.json({ value: [message('m2', { hasAttachments: true })] })],
      [/inbox\/messages/, () => Response.json({ value: [message('m1')], '@odata.nextLink': `${config.graphUrl}/next?page=2` })],
    ]);
    const mail = await all(new ReceiptMailbox(config, http));
    expect(mail.map((m) => m.messageId)).toEqual(['<m1@acme.example>', '<m2@acme.example>']);
    expect(mail[0].from).toBe('billing@acme.example');
    expect(mail[1].files).toEqual([{ fileName: 'receipt.pdf', mimeType: 'application/pdf', data: pdf }]);
    expect(mail[1].skipped).toEqual(['receipt.pdf.exe', 'huge.pdf', 'a mail']);
    expect(calls.filter((c) => c.method !== 'GET').map((c) => c.url)).toEqual(['https://login.example/t/oauth2/v2.0/token']);
    expect(calls.every((c) => c.url.startsWith(config.loginUrl) || c.url.startsWith(config.graphUrl))).toBe(true);
  });

  it('opens only the mail it is told to want', async () => {
    const { http, calls } = graph([
      body(),
      [/inbox\/messages/, () => Response.json({ value: [message('m1', { subject: 'Private', hasAttachments: true }), message('m2')] })],
    ]);
    const out: MailboxMessage[] = [];
    for await (const m of new ReceiptMailbox(config, http).since(new Date(), (m) => m.subject !== 'Private')) out.push(m);
    expect(out.map((m) => m.id)).toEqual(['m2']);
    expect(calls.some((c) => c.url.includes('/messages/m1'))).toBe(false);
    expect(decodeURIComponent(calls[1].url)).not.toContain('body');
  });

  it('refuses a next page on another host', async () => {
    const { http, calls } = graph([
      [/inbox\/messages/, () => Response.json({ value: [], '@odata.nextLink': 'https://elsewhere.example/steal' })],
    ]);
    await expect(all(new ReceiptMailbox(config, http))).rejects.toThrow('another host');
    expect(calls.some((c) => c.url.includes('elsewhere'))).toBe(false);
  });

  it('waits when Microsoft says slow down, and explains a refusal', async () => {
    const waits: number[] = [];
    const busy = graph([
      body(),
      [
        /inbox\/messages/,
        (n) => (n === 1 ? new Response('', { status: 429, headers: { 'retry-after': '7' } }) : Response.json({ value: [message('m1')] })),
      ],
    ]);
    const box = new ReceiptMailbox(config, busy.http, async (ms) => waits.push(ms));
    expect(await all(box)).toHaveLength(1);
    expect(waits).toEqual([7000]);
    const refused = graph([[/inbox\/messages/, () => new Response('', { status: 403 })]]);
    await expect(all(new ReceiptMailbox(config, refused.http))).rejects.toThrow('not allowed to read');
  });

  it('goes by what a file is, not what it is called', () => {
    expect(fileType(pdf)).toBe('application/pdf');
    expect(fileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(fileType(Buffer.from('<html>'))).toBe(null);
  });
});
