import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { aiCompany, aiSource, type AiAccount } from '../banking/bank-ai';
import { TaxLibraryClient } from '../tax-library/tax-library.client';
import { notDeductibleAccount, readReceiptAnswer, READ_VERSION, RECEIPT_MODEL, RECEIPT_SYSTEM, receiptPrompt, receiptSchema, type ReceiptRead } from './lib/receipt-items';

export const READ_TOPIC = 'receipt-read';
const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const RULES = ['general', 'personal', 'meals', 'entertainment', 'gifts'];
const MAX_TEXT = 30_000;
const MAX_FILES = 3;

export type StoredRead = { version: number; at: string; read: ReceiptRead | null };
export type ReceiptJob = {
  id: string;
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  model: string;
  files: { mimeType: string; base64: string }[];
};

const readable = (mimeType: string) => mimeType === 'application/pdf' || PICTURES.has(mimeType);

@Injectable()
export class ReceiptReaderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly library: TaxLibraryClient,
  ) {}

  on(organizationId: string): boolean {
    return aiSource() === 'worker' && aiCompany(organizationId) && process.env.BOOKS_RECEIPT_AI !== 'off';
  }

  async reads(organizationId: string): Promise<Map<string, StoredRead>> {
    const rows = await this.prisma.efileAnswer.findMany({ where: { organizationId, topic: READ_TOPIC } });
    return new Map(rows.map((r) => [r.subject, r.value as unknown as StoredRead]));
  }

  async waiting(organizationId: string): Promise<string[]> {
    const [reads, receipts] = await Promise.all([
      this.reads(organizationId),
      this.prisma.inboxReceipt.findMany({
        where: { organizationId, OR: [{ status: 'ATTACHED' }, { status: 'NEW', owner: { not: 'PERSONAL' } }], kind: { in: ['RECEIPT', 'INVOICE'] }, currency: 'USD', amount: { not: null }, files: { some: {} } },
        select: { id: true },
        orderBy: [{ status: 'asc' }, { docDate: 'desc' }],
      }),
    ]);
    return receipts.map((r) => r.id).filter((id) => (reads.get(id)?.version ?? 0) < READ_VERSION);
  }

  async accounts(organizationId: string): Promise<AiAccount[]> {
    const chart = await this.prisma.account.findMany({
      where: { organizationId, isActive: true },
      select: { id: true, accountNumber: true, name: true, accountType: true, parentId: true },
      orderBy: { accountNumber: 'asc' },
    });
    const parents = new Set(chart.map((a) => a.parentId));
    const none = notDeductibleAccount(chart)?.id;
    return chart
      .filter((a) => a.accountType === 'EXPENSE' && a.id !== none && (!parents.has(a.id) || /^other\b/i.test(a.name)))
      .map((a) => ({ number: a.accountNumber, name: a.name, type: a.accountType }));
  }

  async job(organizationId: string): Promise<ReceiptJob | null> {
    if (!this.on(organizationId)) return null;
    const [id] = await this.waiting(organizationId);
    if (!id) return null;
    const [files, accounts, library] = await Promise.all([
      this.prisma.inboxReceiptFile.findMany({ where: { receiptId: id, receipt: { organizationId } }, orderBy: { position: 'asc' } }),
      this.accounts(organizationId),
      this.library.rules().catch(() => ({ value: null })),
    ]);
    const shown = files.filter((f) => readable(f.mimeType)).slice(0, MAX_FILES);
    const text = shown.length ? [] : files.filter((f) => f.mimeType === 'text/plain').slice(0, 1);
    const rules = (library.value?.rules ?? []).filter((r) => RULES.includes(r.key)).map((r) => `${r.label}: ${r.treatment}`.slice(0, 500));
    return {
      id,
      system: RECEIPT_SYSTEM,
      prompt: receiptPrompt(accounts, rules),
      schema: receiptSchema(accounts),
      model: RECEIPT_MODEL,
      files: [
        ...shown.map((f) => ({ mimeType: f.mimeType, base64: Buffer.from(f.data).toString('base64') })),
        ...text.map((f) => ({ mimeType: 'text/plain', base64: Buffer.from(Buffer.from(f.data).toString('utf8').slice(0, MAX_TEXT)).toString('base64') })),
      ],
    };
  }

  async answer(organizationId: string, body: { id?: unknown; value?: unknown }): Promise<{ read: boolean }> {
    if (!this.on(organizationId)) throw new BadRequestException('Receipt reading is off');
    const receipt = typeof body?.id === 'string' ? await this.prisma.inboxReceipt.findFirst({ where: { id: body.id, organizationId }, select: { id: true } }) : null;
    if (!receipt) throw new BadRequestException('That receipt is not in Books');
    const read = readReceiptAnswer(body.value, await this.accounts(organizationId));
    const value = { version: READ_VERSION, at: new Date().toISOString(), read } as unknown as Prisma.InputJsonValue;
    await this.prisma.efileAnswer.upsert({
      where: { organizationId_topic_subject: { organizationId, topic: READ_TOPIC, subject: receipt.id } },
      create: { organizationId, topic: READ_TOPIC, subject: receipt.id, value, setBy: 'books' },
      update: { value, setBy: 'books' },
    });
    return { read: !!read };
  }
}
