import { UnauthorizedException } from '@nestjs/common';
import { ReceiptFeedController } from './receipt-feed.controller';
import { ReceiptInboxService } from './receipt-inbox.service';

const pdf = Buffer.from('%PDF-1.4\nx').toString('base64');
const mail = (over: Record<string, unknown> = {}) => ({
  messageId: '<1@acme.example>',
  from: 'Billing@Acme.example',
  fromName: 'Acme Billing',
  subject: 'Your receipt from Acme, Inc #2004-3504',
  text: 'Amount paid $200.00',
  receivedAt: '2026-12-30T10:00:00Z',
  files: [{ fileName: 'r.pdf', base64: pdf }, { fileName: 'x.exe', base64: Buffer.from('MZ').toString('base64') }],
  skipped: ['big.zip'],
  ...over,
});

function setup() {
  const kept: any[] = [];
  const saved: any[] = [];
  const prisma = {
    organization: {
      findUnique: async ({ where }: any) => (where.id === 'org1' ? { id: 'org1', settings: { bankGroupAfter: 4 } } : null),
      update: async (q: any) => saved.push(q.data.settings),
    },
    inboxReceipt: {
      findFirst: async ({ where }: any) => kept.find((k) => where.OR?.some((o: any) => o.sourceKey === k.sourceKey)) ?? null,
      create: async ({ data }: any) => kept.push(data),
    },
  };
  return { kept, saved, service: new ReceiptInboxService(prisma as any, {} as any) };
}

const send = (items: any[], over = {}) => ({ organizationId: 'org1', mailbox: 'owner@company.example', items, ...over });

describe('receipts handed over by another program', () => {
  it('keeps a receipt once, with only the files it can open', async () => {
    const { service, kept } = setup();
    expect(await service.handOver(send([mail()]))).toEqual({ read: 1, added: 1, duplicates: 0, leftOut: 0 });
    expect(await service.handOver(send([mail()]))).toMatchObject({ added: 0, duplicates: 1 });
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ sender: 'billing@acme.example', amount: '200.00', docNumber: '2004-3504', note: 'Not kept: big.zip, x.exe' });
    expect(kept[0].files.create).toHaveLength(1);
  });

  it('leaves out anything that is not a receipt, whoever sent it', async () => {
    const { service, kept } = setup();
    const items = [
      mail({ subject: 'Lunch?' }),
      mail({ subject: 'Payment failed for your invoice' }),
      mail({ text: 'Amount paid $5.00 for the patient visit' }),
      mail({ from: 'boss@company.example', subject: 'Invoice question' }),
    ];
    expect(await service.handOver(send(items))).toEqual({ read: 4, added: 0, duplicates: 0, leftOut: 4 });
    expect(kept).toHaveLength(0);
  });

  it('remembers when the mailbox was last checked and keeps other settings', async () => {
    const { service, saved } = setup();
    await service.handOver(send([]));
    expect(saved).toHaveLength(0);
    await service.handOver(send([], { done: true }));
    expect(saved[0]).toMatchObject({ bankGroupAfter: 4, receiptFeed: { mailbox: 'owner@company.example' } });
  });

  it('refuses an unknown company and a caller without the token', async () => {
    const { service } = setup();
    await expect(service.handOver(send([], { organizationId: 'nope' }))).rejects.toThrow('no organization');
    expect(() => new ReceiptFeedController(service).handOver('Bearer wrong', send([]))).toThrow(UnauthorizedException);
  });
});
