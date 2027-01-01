import { Injectable, NotFoundException, BadRequestException, HttpException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { PrismaService } from '../../prisma/prisma.service';
import { JournalService } from '../journal/journal.service';
import { BankAccountService } from './bank-account.service';
import {
  CreateBankTransactionDto,
  CategorizeTransactionDto,
  TransactionStatus,
  ImportStatementDto,
} from './dto/banking.dto';
import { v4 as uuidv4 } from 'uuid';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { JournalSource, JournalType } from '../journal/dto/journal.dto';
import { CATEGORIES, accountFor } from './bank-categories';
import { vendorKey } from './bank-text';
import { isHomeShare, partText, readHomeOffice, readSplit, totalCents, withSplit, type LineSplit } from './bank-split';

type MatchCandidateJournal = Prisma.JournalGetPayload<{ include: { lines: true } }>;

type MatchableTransaction = {
  amount: Prisma.Decimal;
  transactionDate: Date;
  description: string | null;
};

const MATCH_WINDOW = 10 * 86_400_000;
const IMPORT_BATCH = 100;

type Choice = Pick<CategorizeTransactionDto, 'accountId' | 'parts' | 'whole'>;

@Injectable()
export class BankTransactionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly journalService: JournalService,
    private readonly bankAccountService: BankAccountService,
    @InjectQueue('bank-classification') private readonly classificationQueue: Queue,
  ) {}

  async create(organizationId: string, dto: CreateBankTransactionDto) {
    const bankAccount = await this.bankAccountService.findById(
      organizationId,
      dto.bankAccountId,
    );

    const transaction = await this.prisma.$transaction(async (tx) => {
      const line = await tx.bankTransaction.create({
        data: {
          id: uuidv4(),
          bankAccountId: dto.bankAccountId,
          transactionDate: new Date(dto.transactionDate),
          transactionType: dto.type,
          amount: dto.amount,
          description: dto.description,
          reference: dto.reference,
          status: 'UNMATCHED',
          categoryAccountId: dto.categoryAccountId,
          vendorId: dto.vendorId,
          customerId: dto.customerId,
        },
      });
      await this.bankAccountService.applyLines(tx, dto.bankAccountId, [line]);
      return line;
    });

    // Queue for auto-classification
    await this.classificationQueue.add('classify-transaction', {
      transactionId: transaction.id,
      organizationId,
    });

    return transaction;
  }

  async importStatement(organizationId: string, dto: ImportStatementDto) {
    await this.bankAccountService.findById(organizationId, dto.bankAccountId);

    const seen = new Map<string, number>();
    const prepared = dto.rows.map((row) => {
      const date = new Date(row.date);
      if (Number.isNaN(date.getTime())) throw new BadRequestException(`Bad date: ${row.date}`);
      const cents = Math.round(row.amount * 100);
      const description = row.description.trim() || '(no description)';
      let externalId = row.externalId?.trim();
      if (!externalId) {
        const key = [date.toISOString().slice(0, 10), cents, description.toLowerCase(), row.reference?.trim() ?? ''].join('|');
        const n = (seen.get(key) ?? 0) + 1;
        seen.set(key, n);
        externalId = `import:${createHash('sha1').update(`${key}|${n}`).digest('hex')}`;
      }
      return { date, cents, description, reference: row.reference?.trim() || undefined, externalId };
    });

    const existing = await this.prisma.bankTransaction.findMany({
      where: { bankAccountId: dto.bankAccountId, externalId: { in: prepared.map((p) => p.externalId) } },
      select: { externalId: true },
    });
    const have = new Set(existing.map((e) => e.externalId));
    const fresh = prepared.filter((p) => !have.has(p.externalId) && p.cents !== 0);

    const lines = fresh.map((p) => ({
      id: uuidv4(),
      bankAccountId: dto.bankAccountId,
      externalId: p.externalId,
      transactionDate: p.date,
      description: p.description,
      originalDescription: p.description,
      reference: p.reference,
      amount: Math.abs(p.cents) / 100,
      transactionType: p.cents > 0 ? ('CREDIT' as const) : ('DEBIT' as const),
      status: 'UNMATCHED' as const,
      metadata: dto.source ? { importedFrom: dto.source } : undefined,
    }));
    for (let at = 0; at < lines.length; at += IMPORT_BATCH) {
      const batch = lines.slice(at, at + IMPORT_BATCH);
      await this.prisma.$transaction(
        async (tx) => {
          await tx.bankTransaction.createMany({ data: batch });
          await this.bankAccountService.applyLines(tx, dto.bankAccountId, batch);
        },
        { maxWait: 15_000, timeout: 60_000 },
      );
    }
    const created = lines.map((l) => l.id);

    for (const transactionId of created) {
      await this.classificationQueue.add('classify-transaction', { transactionId, organizationId }).catch(() => undefined);
    }

    return {
      imported: created.length,
      duplicates: prepared.filter((p) => have.has(p.externalId)).length,
      skippedZero: prepared.filter((p) => p.cents === 0).length,
    };
  }

  async findAll(
    organizationId: string,
    options: {
      bankAccountId?: string;
      status?: TransactionStatus;
      startDate?: Date;
      endDate?: Date;
      uncategorized?: boolean;
      skip?: number;
      take?: number;
    } = {},
  ) {
    const { bankAccountId, status, startDate, endDate, uncategorized, skip = 0, take = 50 } = options;

    const where: any = {
      bankAccount: { organizationId },
    };

    if (bankAccountId) where.bankAccountId = bankAccountId;
    if (status) where.status = status;
    if (startDate) where.transactionDate = { ...where.transactionDate, gte: startDate };
    if (endDate) where.transactionDate = { ...where.transactionDate, lte: endDate };
    if (uncategorized) where.categoryAccountId = null;

    const [items, total] = await Promise.all([
      this.prisma.bankTransaction.findMany({
        where,
        include: {
          bankAccount: { select: { id: true, accountName: true } },
          categoryAccount: { select: { id: true, accountNumber: true, name: true } },
          vendor: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true } },
          matchedJournal: { select: { id: true, journalNumber: true } },
        },
        orderBy: { transactionDate: 'desc' },
        skip,
        take,
      }),
      this.prisma.bankTransaction.count({ where }),
    ]);

    return { items, total, page: Math.floor(skip / take) + 1, pageSize: take, totalPages: Math.ceil(total / take) };
  }

  async findById(organizationId: string, id: string) {
    const transaction = await this.prisma.bankTransaction.findFirst({
      where: { id, bankAccount: { organizationId } },
      include: {
        bankAccount: true,
        categoryAccount: true,
        vendor: { select: { id: true, name: true, email: true, phone: true, address: true } },
        customer: true,
        matchedJournal: { include: { lines: true } },
      },
    });

    if (!transaction) {
      throw new NotFoundException(`Transaction ${id} not found`);
    }

    return transaction;
  }

  async categorize(organizationId: string, id: string, dto: CategorizeTransactionDto, onlyNew = false) {
    const transaction = await this.findById(organizationId, id);

    if (transaction.status === TransactionStatus.RECONCILED) {
      throw new BadRequestException('Cannot modify reconciled transaction');
    }
    const beingAdded =
      !transaction.matchedJournalId &&
      !['UNMATCHED', 'EXCLUDED'].includes(transaction.status) &&
      Date.now() - transaction.updatedAt.getTime() < 60_000;
    if (beingAdded || (onlyNew && transaction.matchedJournalId)) {
      throw new BadRequestException('This line was just added by someone else');
    }

    const split = await this.splitFor(organizationId, transaction, dto);
    const wanted = split ? split.parts.map((p) => p.accountId) : [dto.accountId];
    const accounts = await this.prisma.account.findMany({ where: { id: { in: wanted }, organizationId, isActive: true } });
    const chosen = wanted.map((accountId) => accounts.find((a) => a.id === accountId));
    if (chosen.some((a) => !a)) throw new BadRequestException(split ? 'Pick an active account for each part' : 'Pick an active account');
    if (wanted.includes(transaction.bankAccount.accountId)) {
      throw new BadRequestException('That is this bank account itself, so the entry would cancel out. Pick where the money went or came from');
    }
    const main = chosen.find((a) => a!.accountType === 'EXPENSE' || a!.accountType === 'REVENUE') ?? chosen[0]!;

    const wasLeftOut = transaction.status === TransactionStatus.EXCLUDED && !transaction.matchedJournalId;
    const { count } = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.bankTransaction.updateMany({
        where: { id, matchedJournalId: transaction.matchedJournalId, status: transaction.status },
        data: {
          ...(!transaction.matchedJournalId && { status: TransactionStatus.CLEARED }),
          categoryAccountId: main.id,
          category: main.name,
          ...((split || readSplit(transaction.metadata)) && { metadata: withSplit(transaction.metadata, split) as Prisma.InputJsonObject }),
          merchantName: transaction.merchantName ?? vendorKey(transaction.description ?? ''),
          vendorId: dto.vendorId,
          customerId: dto.customerId,
          description: dto.description || transaction.description,
        },
      });
      if (updated.count && wasLeftOut) await this.bankAccountService.applyLines(tx, transaction.bankAccountId, [transaction]);
      return updated;
    });
    if (!count) throw new BadRequestException('This line was just added by someone else');

    if (!transaction.matchedJournalId) {
      try {
        await this.createTransactionJournalEntry(organizationId, id);
      } catch (e) {
        await this.prisma.$transaction(async (tx) => {
          await tx.bankTransaction.update({
            where: { id },
            data: {
              status: transaction.status,
              categoryAccountId: transaction.categoryAccountId,
              category: transaction.category,
              metadata: transaction.metadata ?? Prisma.DbNull,
            },
          });
          if (wasLeftOut) await this.bankAccountService.applyLines(tx, transaction.bankAccountId, [transaction], -1);
        });
        throw e;
      }
    }

    // Create categorization rule if requested
    if (dto.createRule && transaction.description) {
      await this.createCategorizationRule(organizationId, transaction, dto);
    }

    return this.findById(organizationId, id);
  }

  private async splitFor(
    organizationId: string,
    line: { amount: Prisma.Decimal; matchedJournalId: string | null; categoryAccountId: string | null; metadata: unknown },
    choice: Choice,
  ): Promise<LineSplit | null> {
    const cents = Math.round(Number(line.amount) * 100);
    const stored = readSplit(line.metadata);
    if (line.matchedJournalId && (choice.parts || stored)) throw new BadRequestException('This line is already in the ledger, so undo it first');
    if (!choice.parts) {
      if (!stored || choice.whole || choice.accountId !== line.categoryAccountId) return null;
      if (totalCents(stored.parts) !== cents) throw new BadRequestException('The amount of this line has changed, so press Update and check it again');
      return stored;
    }
    const parts = choice.parts.map((p) => ({ accountId: p.accountId, cents: Math.round(p.amount * 100), ...(p.note?.trim() && { note: p.note.trim() }) }));
    if (new Set(parts.map((p) => p.accountId)).size !== parts.length) throw new BadRequestException('Use each account once');
    const off = cents - totalCents(parts);
    if (off) throw new BadRequestException(`The parts are $${(Math.abs(off) / 100).toFixed(2)} ${off > 0 ? 'less' : 'more'} than the line`);
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
    const office = readHomeOffice(org?.settings);
    return { parts, ...(isHomeShare(parts, office) && { homeOffice: { officeSqFt: office!.officeSqFt, homeSqFt: office!.homeSqFt } }) };
  }

  async confirm(organizationId: string, items: (Choice & { id: string })[]) {
    const lines = await this.prisma.bankTransaction.findMany({
      where: { id: { in: items.map((i) => i.id) }, bankAccount: { organizationId } },
      include: { bankAccount: { select: { accountId: true } } },
    });
    const inLedger = await this.candidates(organizationId, lines.filter((l) => !l.matchedJournalId));
    const byId = new Map(lines.map((l) => [l.id, l]));
    const skipped: { id: string; reason: string }[] = [];
    let added = 0;
    for (const { id, ...choice } of items) {
      const line = byId.get(id);
      if (!line || line.status !== 'UNMATCHED' || line.matchedJournalId) skipped.push({ id, reason: 'No longer in review' });
      else if (inLedger.get(id)?.length) skipped.push({ id, reason: 'It may already be in the ledger, so match it or add it by itself' });
      else {
        try {
          await this.categorize(organizationId, id, choice, true);
          added++;
        } catch (e) {
          skipped.push({ id, reason: e instanceof HttpException ? e.message : 'It could not be added, so try it again' });
        }
      }
    }
    return { added, skipped };
  }

  async inLedger(organizationId: string): Promise<Set<string>> {
    const lines = await this.prisma.bankTransaction.findMany({
      where: { bankAccount: { organizationId }, status: 'UNMATCHED', matchedJournalId: null },
      include: { bankAccount: { select: { accountId: true } } },
    });
    const found = await this.candidates(organizationId, lines);
    return new Set(lines.filter((l) => found.get(l.id)?.length).map((l) => l.id));
  }

  async undo(organizationId: string, ids: string[]) {
    const skipped: { id: string; reason: string }[] = [];
    let undone = 0;
    for (const id of [...new Set(ids)]) {
      const reason = await this.undoOne(organizationId, id);
      if (reason) skipped.push({ id, reason });
      else undone++;
    }
    return { undone, skipped };
  }

  private async undoOne(organizationId: string, id: string): Promise<string | null> {
    const line = await this.prisma.bankTransaction.findFirst({
      where: { id, bankAccount: { organizationId } },
      include: { matchedJournal: { select: { id: true, sourceType: true, status: true, reversedByJournalId: true, _count: { select: { matchedBankTransactions: true } } } } },
    });
    const entry = line?.matchedJournal;
    if (!line || !entry || line.status === 'UNMATCHED') return 'It is not in the ledger';
    if (line.status === 'RECONCILED') return 'It is part of a finished reconciliation';
    if (line.matchMethod || entry.sourceType !== 'BANK_FEED' || entry._count.matchedBankTransactions !== 1) return 'It was matched to an entry made elsewhere';
    if (entry.status !== 'POSTED' || entry.reversedByJournalId) return 'Its entry was already reversed or voided';

    const metadata = withSplit(line.metadata, null) as Prisma.JsonObject;
    delete metadata.suggestion;
    const { count } = await this.prisma.bankTransaction.updateMany({
      where: { id, status: line.status, matchedJournalId: entry.id },
      data: { status: 'UNMATCHED', matchedJournalId: null, categoryAccountId: null, category: null, metadata },
    });
    if (!count) return 'It was just changed by someone else';
    try {
      await this.journalService.void(organizationId, entry.id, 'Taken back to bank review');
    } catch (e) {
      await this.prisma.bankTransaction.updateMany({
        where: { id, status: 'UNMATCHED', matchedJournalId: null },
        data: {
          status: line.status,
          matchedJournalId: entry.id,
          categoryAccountId: line.categoryAccountId,
          category: line.category,
          metadata: line.metadata ?? Prisma.DbNull,
        },
      });
      return e instanceof HttpException ? e.message : 'It could not be undone, so try it again';
    }
    return null;
  }

  async vendorKeys(organizationId: string, ids: string[]) {
    const rows = await this.prisma.bankTransaction.findMany({
      where: { id: { in: ids }, bankAccount: { organizationId } },
      select: { description: true },
    });
    return rows.map((r) => vendorKey(r.description ?? ''));
  }

  async matchToJournal(organizationId: string, id: string, journalId: string) {
    const transaction = await this.findById(organizationId, id);
    if (transaction.matchedJournalId) throw new BadRequestException('This line is already in the ledger');
    const candidate = (await this.candidates(organizationId, [transaction])).get(id)?.find((j) => j.id === journalId);
    if (!candidate) {
      throw new BadRequestException('That entry does not have the same amount on this bank account, or it is already matched');
    }

    const { count } = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.bankTransaction.updateMany({
        where: { id, matchedJournalId: null, status: transaction.status },
        data: {
          matchedJournalId: journalId,
          status: TransactionStatus.CLEARED,
          matchMethod: 'MANUAL',
          ...(readSplit(transaction.metadata) && { metadata: withSplit(transaction.metadata, null) as Prisma.InputJsonObject }),
        },
      });
      if (updated.count && transaction.status === TransactionStatus.EXCLUDED) {
        await this.bankAccountService.applyLines(tx, transaction.bankAccountId, [transaction]);
      }
      return updated;
    });
    if (!count) throw new BadRequestException('This line is already in the ledger');
    return this.findById(organizationId, id);
  }

  async exclude(organizationId: string, id: string) {
    const transaction = await this.findById(organizationId, id);

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.bankTransaction.updateMany({
        where: { id, status: { not: TransactionStatus.EXCLUDED } },
        data: {
          status: TransactionStatus.EXCLUDED,
          ...(readSplit(transaction.metadata) && { metadata: withSplit(transaction.metadata, null) as Prisma.InputJsonObject }),
          merchantName: transaction.merchantName ?? vendorKey(transaction.description ?? ''),
        },
      });
      if (count) await this.bankAccountService.applyLines(tx, transaction.bankAccountId, [transaction], -1);
    });

    return this.findById(organizationId, id);
  }

  async findPotentialMatches(organizationId: string, transactionId: string) {
    const transaction = await this.findById(organizationId, transactionId);
    const found = (await this.candidates(organizationId, [transaction])).get(transactionId) ?? [];
    return found.map((j) => this.matchView(transaction, j));
  }

  async matchSuggestions(organizationId: string) {
    const transactions = await this.prisma.bankTransaction.findMany({
      where: { bankAccount: { organizationId }, status: 'UNMATCHED', matchedJournalId: null },
      include: { bankAccount: { select: { accountId: true } } },
      orderBy: { transactionDate: 'desc' },
      take: 200,
    });
    const found = await this.candidates(organizationId, transactions);
    const taken = new Set<string>();
    const suggestions: Record<string, ReturnType<typeof this.matchView>> = {};
    for (const t of transactions) {
      const best = (found.get(t.id) ?? [])
        .filter((j) => !taken.has(j.id))
        .map((j) => this.matchView(t, j))
        .sort((x, y) => y.matchScore - x.matchScore)[0];
      if (best) {
        taken.add(best.journalId);
        suggestions[t.id] = best;
      }
    }
    return suggestions;
  }

  private async candidates(
    organizationId: string,
    transactions: (MatchableTransaction & { id: string; transactionType: string; bankAccount: { accountId: string } })[],
  ) {
    const result = new Map<string, MatchCandidateJournal[]>();
    if (!transactions.length) return result;
    const times = transactions.map((t) => t.transactionDate.getTime());
    const journals = await this.prisma.journal.findMany({
      where: {
        organizationId,
        status: 'POSTED',
        isReversing: false,
        reversedByJournalId: null,
        matchedBankTransactions: { none: {} },
        journalDate: { gte: new Date(Math.min(...times) - MATCH_WINDOW), lte: new Date(Math.max(...times) + MATCH_WINDOW) },
        lines: { some: { accountId: { in: [...new Set(transactions.map((t) => t.bankAccount.accountId))] } } },
      },
      include: { lines: true },
    });
    const cents = (v: Prisma.Decimal | number) => Math.round(Math.abs(Number(v)) * 100);
    for (const t of transactions) {
      const side = t.transactionType === 'CREDIT' ? 'debit' : 'credit';
      result.set(
        t.id,
        journals.filter(
          (j) =>
            Math.abs(j.journalDate.getTime() - t.transactionDate.getTime()) <= MATCH_WINDOW &&
            j.lines.some((l) => l.accountId === t.bankAccount.accountId && cents(l[side]) === cents(t.amount)),
        ),
      );
    }
    return result;
  }

  private matchView(transaction: MatchableTransaction, j: MatchCandidateJournal) {
    return {
      journalId: j.id,
      entryNumber: j.journalNumber,
      date: j.journalDate,
      reference: j.reference,
      description: j.description,
      amount: this.journalAmount(j),
      matchScore: this.calculateMatchScore(transaction, j),
    };
  }

  async getUncategorizedCount(organizationId: string, bankAccountId?: string) {
    const where: any = {
      bankAccount: { organizationId },
      categoryAccountId: null,
      matchedJournalId: null,
      status: { not: TransactionStatus.EXCLUDED },
    };

    if (bankAccountId) where.bankAccountId = bankAccountId;

    return this.prisma.bankTransaction.count({ where });
  }

  private async createTransactionJournalEntry(organizationId: string, transactionId: string) {
    const transaction = await this.findById(organizationId, transactionId);

    if (!transaction.categoryAccountId) return;

    const bankAccount = transaction.bankAccount;
    if (!bankAccount?.accountId) return;

    const amount = parseFloat(transaction.amount.toString());
    const lineDescription = transaction.description ?? undefined;
    // Money out of the bank (DEBIT): debit the category account, credit the bank GL account.
    // Money into the bank: debit the bank GL account, credit the category account.
    const split = readSplit(transaction.metadata);
    const fees = split ? null : await this.payoutFees(organizationId, transaction);
    const spent = transaction.transactionType === 'DEBIT';
    const accounts = split
      ? split.parts.map((p, i) => ({ accountId: p.accountId, amount: p.cents / 100, description: partText(transaction.description ?? 'Bank transaction', split, i) }))
      : [{ accountId: transaction.categoryAccountId, amount: fees ? fees.gross : amount, description: lineDescription }];
    const lines = spent
      ? [
          ...accounts.map(({ amount: debit, ...line }) => ({ ...line, debit })),
          { accountId: bankAccount.accountId, credit: amount, description: lineDescription },
        ]
      : [
          { accountId: bankAccount.accountId, debit: amount, description: lineDescription },
          ...(fees ? [{ accountId: fees.accountId, debit: fees.fees, description: 'Card processing fees' }] : []),
          ...accounts.map(({ amount: credit, ...line }) => ({ ...line, credit })),
        ];

    const entry = {
      date: transaction.transactionDate.toISOString(),
      type: JournalType.GENERAL,
      source: JournalSource.BANK_FEED,
      reference: transaction.reference || undefined,
      description: transaction.description || 'Bank transaction',
      lines,
    };
    const journal = await this.createEntry(organizationId, entry);
    try {
      await this.journalService.post(organizationId, journal.id);
    } catch (e) {
      await this.journalService.delete(organizationId, journal.id);
      throw e;
    }

    await this.prisma.bankTransaction.update({
      where: { id: transactionId },
      data: {
        matchedJournalId: journal.id,
        status: TransactionStatus.CLEARED,
      },
    });
  }

  private async createEntry(organizationId: string, entry: Parameters<JournalService['create']>[1]) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.journalService.create(organizationId, entry);
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002' || attempt === 5) throw e;
        await new Promise((resolve) => setTimeout(resolve, 40 * attempt * Math.random()));
      }
    }
  }

  private async payoutFees(
    organizationId: string,
    line: { transactionType: string; amount: unknown; metadata: unknown; categoryAccount: { accountType: string } | null },
  ) {
    const payout = (line.metadata as { payout?: { gross: number; fees: number } } | null)?.payout;
    if (!payout || payout.fees <= 0 || line.transactionType !== 'CREDIT' || line.categoryAccount?.accountType !== 'REVENUE') return null;
    if (payout.gross - payout.fees !== Math.round(Number(line.amount) * 100)) return null;
    const chart = await this.prisma.account.findMany({ where: { organizationId, isActive: true } });
    const account = accountFor(CATEGORIES.find((c) => c.key === 'processing-fees')!, chart);
    return account ? { accountId: account.id, gross: payout.gross / 100, fees: payout.fees / 100 } : null;
  }

  private async createCategorizationRule(
    organizationId: string,
    transaction: { description: string | null },
    categorization: CategorizeTransactionDto,
  ) {
    // Store rule for future auto-categorization
    await this.prisma.bankFeedRule.create({
      data: {
        id: uuidv4(),
        organizationId,
        name: `Auto-categorize: ${transaction.description?.substring(0, 50)}`,
        descriptionContains: transaction.description,
        matchPattern: transaction.description,
        matchType: 'CONTAINS',
        accountId: categorization.accountId,
        categoryAccountId: categorization.accountId,
        vendorId: categorization.vendorId,
        customerId: categorization.customerId,
        isActive: true,
      },
    });
  }

  /** Total of the journal's debit side (equals the credit side for a balanced entry). */
  private journalAmount(journal: MatchCandidateJournal): number {
    return journal.lines.reduce(
      (sum, l) => sum + Number(l.debit ?? 0) + Number(l.credit ?? 0),
      0,
    ) / 2;
  }

  private calculateMatchScore(transaction: MatchableTransaction, journal: MatchCandidateJournal): number {
    let score = 0;

    // Amount match
    const txnAmount = parseFloat(transaction.amount.toString());
    const journalAmount = this.journalAmount(journal);

    if (Math.abs(txnAmount - journalAmount) < 0.01) {
      score += 50;
    } else if (Math.abs(txnAmount - journalAmount) / txnAmount < 0.01) {
      score += 30;
    }

    // Date proximity
    const daysDiff = Math.abs(
      (new Date(transaction.transactionDate).getTime() - new Date(journal.journalDate).getTime()) /
        (1000 * 60 * 60 * 24),
    );
    score += Math.max(0, 30 - daysDiff * 5);

    // Description similarity (simple)
    if (
      transaction.description &&
      journal.description &&
      transaction.description.toLowerCase().includes(journal.description.toLowerCase().substring(0, 10))
    ) {
      score += 20;
    }

    return Math.min(100, score);
  }
}
