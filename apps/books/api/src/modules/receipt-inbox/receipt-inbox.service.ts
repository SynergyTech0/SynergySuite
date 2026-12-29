import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../../prisma/prisma.service';
import { holdReason } from '../banking/bank-text';
import { ExpenseService, RECEIPT_LIMIT, type ExpenseUser } from '../expense/expense.service';
import type { ChangeReceiptDto, ImportedReceiptDto, PairDto, ReceiptExpenseDto, ReceiptFeedDto } from './receipt-inbox.dto';
import { FILE_LIMIT, fileType, mailboxConfig, MailboxError, ReceiptMailbox, type MailFile, type MailboxMessage } from './receipt-mailbox';
import { isReceipt, mayBeReceipt, readMail } from './receipt-mail';
import { matchReceipts, type MatchLine, type ReceiptKind } from './receipt-match';

export type ReceiptStatus = 'NEW' | 'ATTACHED' | 'EXPENSED' | 'DISMISSED';
const STATUSES: ReceiptStatus[] = ['NEW', 'ATTACHED', 'EXPENSED', 'DISMISSED'];
const DAY = 86_400_000;

type NewReceipt = Omit<Prisma.InboxReceiptUncheckedCreateInput, 'id' | 'organizationId' | 'files'> & { files: MailFile[] };

const include = {
  files: { select: { id: true, fileName: true, mimeType: true, fileSize: true }, orderBy: { position: 'asc' } },
  bankTransaction: {
    select: { id: true, transactionDate: true, description: true, amount: true, status: true, matchedJournalId: true },
  },
} satisfies Prisma.InboxReceiptInclude;

const toMoney = (cents: number | null) => (cents === null ? null : (cents / 100).toFixed(2));
const toCents = (amount: Prisma.Decimal | null) => (amount === null ? null : Math.round(Number(amount) * 100));
const vendorKey = (vendor: string | null | undefined) => (vendor ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);

@Injectable()
export class ReceiptInboxService {
  private readonly logger = new Logger(ReceiptInboxService.name);
  private checking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly expenses: ExpenseService,
  ) {}

  async list(organizationId: string, status = 'NEW') {
    if (!STATUSES.includes(status as ReceiptStatus)) throw new BadRequestException('Unknown receipt status');
    const [items, counts, matches, feed] = await Promise.all([
      this.prisma.inboxReceipt.findMany({ where: { organizationId, status }, include, orderBy: { docDate: 'desc' }, take: 500 }),
      this.prisma.inboxReceipt.groupBy({ by: ['status'], where: { organizationId }, _count: { _all: true } }),
      status === 'NEW' ? this.suggest(organizationId) : Promise.resolve(new Map()),
      this.settings(organizationId).then((x) => (x.receiptFeed as { mailbox: string; checkedAt: string } | undefined) ?? null),
    ]);
    return {
      items: items.map((item) => ({ ...item, suggestion: matches.get(item.id) ?? null })),
      counts: Object.fromEntries(STATUSES.map((s) => [s, counts.find((c) => c.status === s)?._count._all ?? 0])),
      mailbox: mailboxConfig()?.company === organizationId ? mailboxConfig()!.mailbox : null,
      feed,
    };
  }

  async missing(organizationId: string) {
    const lines = await this.prisma.bankTransaction.findMany({
      where: {
        bankAccount: { organizationId },
        transactionType: 'DEBIT',
        status: { not: 'EXCLUDED' },
        inboxReceipts: { none: {} },
      },
      select: {
        id: true,
        transactionDate: true,
        description: true,
        amount: true,
        status: true,
        matchedJournalId: true,
        categoryAccount: { select: { id: true, accountNumber: true, name: true } },
      },
      orderBy: { transactionDate: 'desc' },
      take: 1000,
    });
    const journals = lines.flatMap((l) => (l.matchedJournalId ? [l.matchedJournalId] : []));
    const covered = new Set(
      journals.length
        ? (
            await this.prisma.expense.findMany({
              where: { organizationId, receipt: { isNot: null }, detail: { journalId: { in: journals } } },
              select: { detail: { select: { journalId: true } } },
            })
          ).map((e) => e.detail?.journalId)
        : [],
    );
    const items = lines
      .filter((l) => !l.matchedJournalId || !covered.has(l.matchedJournalId))
      .map((l) => ({ ...l, why: holdReason(l.description ?? '', 'DEBIT') }))
      .filter((l) => l.why !== 'payout' && l.why !== 'returned');
    return { items, total: items.length };
  }

  async file(organizationId: string, id: string, fileId: string) {
    const file = await this.prisma.inboxReceiptFile.findFirst({ where: { id: fileId, receiptId: id, receipt: { organizationId } } });
    if (!file) throw new NotFoundException('Receipt file not found');
    return file;
  }

  async import(organizationId: string, items: ImportedReceiptDto[], user: ExpenseUser) {
    const result = await this.add(
      organizationId,
      items.map((item) => ({
        source: 'IMPORT',
        sourceKey: `import:${item.key}`,
        kind: item.kind,
        owner: item.owner,
        ownerSetBy: null,
        mailbox: item.mailbox,
        sender: item.sender,
        subject: item.subject,
        vendor: item.vendor?.trim() || null,
        docNumber: item.docNumber?.trim() || null,
        docDate: new Date(`${item.date}T00:00:00Z`),
        amount: item.amount ?? null,
        paidWith: item.paidWith ?? null,
        note: item.note ?? null,
        files: item.files.map((f) => this.readFile(f)),
      })),
    );
    await this.audit(organizationId, 'inbox', 'IMPORT', user, `${result.added} receipts added, ${result.duplicates} already here`);
    return result;
  }

  async attach(organizationId: string, pairs: PairDto[], user: ExpenseUser) {
    let attached = 0;
    const skipped: { receiptId: string; reason: string }[] = [];
    const lines = new Set(
      (
        await this.prisma.bankTransaction.findMany({
          where: { id: { in: pairs.map((p) => p.bankTransactionId) }, bankAccount: { organizationId } },
          select: { id: true },
        })
      ).map((l) => l.id),
    );
    for (const { receiptId, bankTransactionId } of pairs) {
      if (!lines.has(bankTransactionId)) {
        skipped.push({ receiptId, reason: 'That bank line was not found' });
        continue;
      }
      if (await this.claim(organizationId, receiptId, 'NEW', { status: 'ATTACHED', bankTransactionId }, user)) {
        attached++;
        await this.audit(organizationId, receiptId, 'UPDATE', user, `Attached to bank line ${bankTransactionId}`);
      } else skipped.push({ receiptId, reason: 'That receipt was already handled' });
    }
    return { attached, skipped };
  }

  async release(organizationId: string, id: string, user: ExpenseUser) {
    const receipt = await this.get(organizationId, id);
    if (receipt.status === 'EXPENSED') {
      const expense = await this.prisma.expense.findFirst({ where: { id: receipt.expenseId ?? '', organizationId } });
      if (expense) throw new BadRequestException(`Delete expense ${expense.expenseNumber} first, then put this receipt back`);
    }
    if (receipt.status === 'NEW') return receipt;
    const done = await this.claim(
      organizationId,
      id,
      receipt.status as ReceiptStatus,
      { status: 'NEW', bankTransactionId: null, expenseId: null },
      user,
    );
    if (!done) throw new ConflictException('This receipt was just changed. Reload and try again.');
    await this.audit(organizationId, id, 'UPDATE', user, 'Put back to match');
    return this.get(organizationId, id);
  }

  async dismiss(organizationId: string, id: string, user: ExpenseUser) {
    if (!(await this.claim(organizationId, id, 'NEW', { status: 'DISMISSED' }, user))) {
      throw new ConflictException('This receipt was already handled');
    }
    await this.audit(organizationId, id, 'UPDATE', user, 'Set aside');
    return this.get(organizationId, id);
  }

  async change(organizationId: string, id: string, dto: ChangeReceiptDto, user: ExpenseUser) {
    await this.get(organizationId, id);
    await this.prisma.inboxReceipt.update({
      where: { id },
      data: {
        ...(dto.owner && { owner: dto.owner, ownerSetBy: user.email }),
        ...(dto.amount !== undefined && { amount: dto.amount }),
        ...(dto.vendor !== undefined && { vendor: dto.vendor.trim() || null }),
        ...(dto.date && { docDate: new Date(`${dto.date}T00:00:00Z`) }),
        ...(dto.note !== undefined && { note: dto.note.trim() || null }),
      },
    });
    await this.audit(organizationId, id, 'UPDATE', user, 'Details changed');
    return this.get(organizationId, id);
  }

  async toExpense(organizationId: string, id: string, dto: ReceiptExpenseDto, user: ExpenseUser) {
    const receipt = await this.get(organizationId, id);
    if (receipt.status !== 'NEW') throw new ConflictException('This receipt was already handled');
    if (receipt.kind === 'REFUND') throw new BadRequestException('A refund is not an expense');
    if (receipt.amount === null) throw new BadRequestException('Fill in the amount first');
    const usable = receipt.files.find((f) => f.mimeType !== 'text/plain' && f.fileSize <= RECEIPT_LIMIT);
    const file = usable && (await this.file(organizationId, id, usable.id));
    if (!(await this.claim(organizationId, id, 'NEW', { status: 'EXPENSED' }, user))) {
      throw new ConflictException('This receipt was already handled');
    }
    try {
      const expense = await this.expenses.create(
        organizationId,
        {
          expenseDate: receipt.docDate.toISOString().slice(0, 10),
          amount: Number(receipt.amount),
          merchant: receipt.vendor ?? receipt.sender ?? 'Unknown',
          accountId: dto.accountId,
          reimbursable: dto.reimbursable,
          paidFromAccountId: dto.paidFromAccountId,
          notes: [receipt.docNumber && `Receipt ${receipt.docNumber}`, receipt.paidWith && `Paid with ${receipt.paidWith}`]
            .filter(Boolean)
            .join('. '),
          ...(file && {
            receipt: { fileName: file.fileName, mimeType: file.mimeType, base64: Buffer.from(file.data).toString('base64') },
          }),
        },
        user,
      );
      await this.prisma.inboxReceipt.update({ where: { id }, data: { expenseId: expense.id } });
      return { receipt: await this.get(organizationId, id), expense };
    } catch (e) {
      await this.prisma.inboxReceipt.update({ where: { id }, data: { status: 'NEW' } });
      throw e;
    }
  }

  @Cron('12 * * * *')
  async checkQuietly() {
    const config = mailboxConfig();
    if (!config) return;
    await this.check(config.company).catch((e: Error) => this.logger.warn(`Receipts mailbox: ${e.message}`));
  }

  async check(organizationId: string) {
    const config = mailboxConfig();
    if (!config || config.company !== organizationId) throw new BadRequestException('No receipts mailbox is connected to this company');
    if (this.checking) throw new ConflictException('The mailbox is already being checked');
    this.checking = true;
    try {
      return await this.read(organizationId, new ReceiptMailbox(config), config.mailbox);
    } catch (e) {
      if (e instanceof MailboxError) throw new BadRequestException(e.message);
      throw e;
    } finally {
      this.checking = false;
    }
  }

  async read(organizationId: string, box: Pick<ReceiptMailbox, 'since'>, mailbox: string) {
    const last = await this.prisma.inboxReceipt.findFirst({
      where: { organizationId, source: 'EMAIL' },
      orderBy: { receivedAt: 'desc' },
      select: { receivedAt: true },
    });
    const from = new Date((last?.receivedAt?.getTime() ?? Date.now() - 27 * DAY) - 3 * DAY);
    const totals = { read: 0, added: 0, duplicates: 0, leftOut: 0 };
    for await (const mail of box.since(from, (m) => mayBeReceipt(m, mailbox))) {
      totals.read++;
      const receipt = await this.fromMail(organizationId, mail, mailbox);
      if (!receipt) {
        totals.leftOut++;
        continue;
      }
      const { added, duplicates } = await this.add(organizationId, [receipt]);
      totals.added += added;
      totals.duplicates += duplicates;
    }
    return totals;
  }

  async handOver(dto: ReceiptFeedDto) {
    const org = await this.prisma.organization.findUnique({ where: { id: dto.organizationId }, select: { id: true } });
    if (!org) throw new NotFoundException('Books has no organization with that ID');
    const totals = { read: 0, added: 0, duplicates: 0, leftOut: 0 };
    for (const item of dto.items) {
      totals.read++;
      const from = item.from.toLowerCase();
      const skipped = [...(item.skipped ?? [])];
      const files: MailFile[] = [];
      for (const f of item.files) {
        const data = Buffer.from(f.base64, 'base64');
        const mimeType = fileType(data);
        if (mimeType && data.length <= FILE_LIMIT) files.push({ fileName: f.fileName, mimeType, data });
        else skipped.push(f.fileName);
      }
      const receipt = mayBeReceipt({ from, subject: item.subject }, dto.mailbox)
        ? await this.fromMail(
            org.id,
            {
              id: item.messageId,
              messageId: item.messageId,
              from,
              fromName: item.fromName ?? '',
              subject: item.subject,
              text: item.text,
              receivedAt: new Date(item.receivedAt),
              files,
              skipped,
            },
            dto.mailbox,
          )
        : null;
      if (!receipt) {
        totals.leftOut++;
        continue;
      }
      const { added, duplicates } = await this.add(org.id, [receipt]);
      totals.added += added;
      totals.duplicates += duplicates;
    }
    if (dto.done) {
      const settings = await this.settings(org.id);
      await this.prisma.organization.update({
        where: { id: org.id },
        data: {
          settings: { ...settings, receiptFeed: { mailbox: dto.mailbox, checkedAt: new Date().toISOString() } } as Prisma.InputJsonObject,
        },
      });
    }
    return totals;
  }

  private async settings(organizationId: string): Promise<Record<string, unknown>> {
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
    const settings = org?.settings;
    return settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {};
  }

  private async fromMail(organizationId: string, mail: MailboxMessage, mailbox: string): Promise<NewReceipt | null> {
    const found = readMail({
      from: mail.from,
      fromName: mail.fromName,
      subject: mail.subject,
      text: mail.text,
      receivedAt: mail.receivedAt,
      fileNames: mail.files.map((f) => f.fileName),
    });
    if (!isReceipt(found, { subject: mail.subject, text: mail.text, fileNames: mail.files.map((f) => f.fileName) })) return null;
    const files = mail.files.length
      ? mail.files
      : [{ fileName: 'Email.txt', mimeType: 'text/plain', data: Buffer.from(this.asText(mail), 'utf8') }];
    return {
      source: 'EMAIL',
      sourceKey: `mail:${mail.messageId}`.slice(0, 400),
      kind: found.kind,
      owner: await this.usualOwner(organizationId, found.vendor),
      mailbox,
      sender: found.sender.slice(0, 320),
      subject: mail.subject.slice(0, 500),
      receivedAt: mail.receivedAt,
      vendor: found.vendor,
      docNumber: found.docNumber,
      docDate: new Date(`${this.localDay(found.date)}T00:00:00Z`),
      amount: toMoney(found.cents),
      currency: found.currency,
      paidWith: found.paidWith,
      note: mail.skipped.length ? `Not kept: ${mail.skipped.join(', ')}`.slice(0, 1000) : null,
      files,
    };
  }

  private localDay(date: Date) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: process.env.BOOKS_TIME_ZONE || 'America/New_York' }).format(date);
  }

  private asText(mail: MailboxMessage) {
    return `From: ${mail.fromName} <${mail.from}>\nDate: ${mail.receivedAt.toISOString()}\nSubject: ${mail.subject}\n\n${mail.text}`.slice(0, 200_000);
  }

  private async usualOwner(organizationId: string, vendor: string | null) {
    const key = vendorKey(vendor);
    if (!key) return 'UNSURE';
    const past = await this.prisma.inboxReceipt.findFirst({
      where: { organizationId, vendorKey: key, ownerSetBy: { not: null } },
      orderBy: { updatedAt: 'desc' },
      select: { owner: true },
    });
    return past?.owner ?? 'UNSURE';
  }

  private async add(organizationId: string, items: NewReceipt[]) {
    let added = 0;
    let duplicates = 0;
    for (const { files, ...data } of items) {
      const key = vendorKey(data.vendor);
      const known =
        (await this.prisma.inboxReceipt.findFirst({ where: { organizationId, sourceKey: data.sourceKey }, select: { id: true } })) ??
        (data.docNumber && data.amount !== null
          ? (
              await this.prisma.inboxReceipt.findMany({
                where: { organizationId, docNumber: data.docNumber, amount: data.amount, kind: data.kind },
                select: { vendorKey: true },
              })
            ).find((k) => key && k.vendorKey && (key.startsWith(k.vendorKey) || k.vendorKey.startsWith(key)))
          : null);
      if (known) {
        duplicates++;
        continue;
      }
      try {
        await this.prisma.inboxReceipt.create({
          data: {
            ...data,
            id: uuidv4(),
            organizationId,
            vendorKey: key,
            files: {
              create: files.map((f, position) => ({
                id: uuidv4(),
                position,
                fileName: f.fileName,
                mimeType: f.mimeType,
                fileSize: f.data.length,
                sha256: createHash('sha256').update(f.data).digest('hex'),
                data: f.data,
              })),
            },
          },
        });
        added++;
      } catch (e) {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
        duplicates++;
      }
    }
    return { added, duplicates };
  }

  private async suggest(organizationId: string) {
    const [receipts, lines] = await Promise.all([
      this.prisma.inboxReceipt.findMany({
        where: { organizationId, status: 'NEW', kind: { in: ['RECEIPT', 'INVOICE', 'REFUND'] }, amount: { not: null }, currency: 'USD' },
        select: { id: true, kind: true, vendor: true, docNumber: true, paidWith: true, amount: true, docDate: true },
      }),
      this.prisma.bankTransaction.findMany({
        where: { bankAccount: { organizationId }, status: { not: 'EXCLUDED' }, inboxReceipts: { none: {} } },
        select: { id: true, description: true, originalDescription: true, transactionType: true, amount: true, transactionDate: true },
      }),
    ]);
    const byId = new Map(lines.map((l) => [l.id, l]));
    const matches = matchReceipts(
      receipts.map((r) => ({
        id: r.id,
        kind: r.kind as ReceiptKind,
        vendor: r.vendor,
        docNumber: r.docNumber,
        paidWith: r.paidWith,
        cents: toCents(r.amount),
        date: r.docDate,
      })),
      lines.map((l) => ({
        id: l.id,
        description: l.originalDescription ?? l.description ?? '',
        direction: l.transactionType as MatchLine['direction'],
        cents: Math.abs(toCents(l.amount)!),
        date: l.transactionDate,
      })),
    );
    return new Map(
      matches.map((m) => {
        const line = byId.get(m.lineId)!;
        return [
          m.receiptId,
          {
            bankTransactionId: m.lineId,
            sure: m.sure,
            why: m.why,
            date: line.transactionDate,
            description: line.description,
            amount: line.amount,
          },
        ];
      }),
    );
  }

  private readFile(dto: { fileName: string; mimeType: string; base64: string }): MailFile {
    const data = Buffer.from(dto.base64, 'base64');
    if (!data.length) throw new BadRequestException(`${dto.fileName} is empty`);
    if (data.length > FILE_LIMIT) throw new BadRequestException(`${dto.fileName} is over 5 MB`);
    const found = fileType(data);
    const isText = !found && dto.mimeType === 'text/plain' && !data.includes(0);
    if (!found && !isText) throw new BadRequestException(`${dto.fileName} is not a PDF, a photo or plain text`);
    return { fileName: dto.fileName, mimeType: found ?? 'text/plain', data };
  }

  private async get(organizationId: string, id: string) {
    const receipt = await this.prisma.inboxReceipt.findFirst({ where: { id, organizationId }, include });
    if (!receipt) throw new NotFoundException('Receipt not found');
    return receipt;
  }

  private async claim(
    organizationId: string,
    id: string,
    from: ReceiptStatus,
    data: Prisma.InboxReceiptUncheckedUpdateManyInput,
    user: ExpenseUser,
  ) {
    const { count } = await this.prisma.inboxReceipt.updateMany({
      where: { id, organizationId, status: from },
      data: { ...data, handledBy: user.email, handledAt: new Date() },
    });
    return count === 1;
  }

  private audit(organizationId: string, entityId: string, actionType: 'UPDATE' | 'IMPORT', user: ExpenseUser, notes: string) {
    return this.prisma.auditTrailEntry.create({
      data: { organizationId, actionType, entityType: 'Receipt', entityId, userId: user.id, userEmail: user.email, notes },
    });
  }
}
