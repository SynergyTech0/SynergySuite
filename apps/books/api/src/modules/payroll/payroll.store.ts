import { Injectable } from '@nestjs/common';
import { Prisma, type PayPerson as PersonRow, type PayRun as RunRow, type PayRunCheck as CheckRow } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { CheckInRun, CompanySettings, PayCheck, PayPerson, PayrollStore, PayRun, RunStatus } from './lib/types';

type Db = PrismaService | Prisma.TransactionClient;

const json = (v: unknown): Prisma.InputJsonValue => v as Prisma.InputJsonValue;
const when = (s: string | null | undefined): Date | null | undefined => (s ? new Date(s) : (s as null | undefined));

const toPerson = ({ organizationId: _org, updatedBy: _by, updatedAt: _at, ...r }: PersonRow): PayPerson => ({
  ...r,
  setup: r.setup as unknown as PayPerson['setup'],
  deductions: r.deductions as unknown as PayPerson['deductions'],
  bankType: r.bankType as PayPerson['bankType'],
});

const toRun = ({ organizationId: _org, createdAt: _at, ...r }: RunRow): PayRun => ({
  ...r,
  frequency: r.frequency as PayRun['frequency'],
  status: r.status as RunStatus,
  totals: r.totals as unknown as PayRun['totals'],
  warnings: r.warnings as unknown as string[],
  approvedAt: r.approvedAt?.toISOString() ?? null,
  paidAt: r.paidAt?.toISOString() ?? null,
});

const toCheck = (r: CheckRow): PayCheck => ({
  id: r.id,
  runId: r.runId,
  personId: r.personId,
  workerKey: r.workerKey,
  name: r.name,
  email: r.email,
  hours: r.hours as unknown as PayCheck['hours'],
  profile: r.profile as unknown as PayCheck['profile'],
  result: r.result as unknown as PayCheck['result'],
});

class Store implements PayrollStore {
  constructor(protected readonly db: Db) {}

  async change<T>(_org: string, work: (store: PayrollStore) => Promise<T>): Promise<T> {
    return work(this);
  }

  async settings(org: string): Promise<{ settings: CompanySettings | null; offsetSecret: string | null }> {
    const row = await this.db.payCompany.findUnique({ where: { organizationId: org } });
    return { settings: (row?.settings as unknown as CompanySettings) ?? null, offsetSecret: row?.offsetSecret ?? null };
  }

  async saveSettings(org: string, settings: CompanySettings, offsetSecret: string | null, by: string): Promise<void> {
    const values = { settings: json(settings), offsetSecret, updatedBy: by };
    await this.db.payCompany.upsert({ where: { organizationId: org }, create: { organizationId: org, ...values }, update: values });
  }

  async nextRunNumber(org: string): Promise<number> {
    return (await this.db.payCompany.update({ where: { organizationId: org }, data: { lastRun: { increment: 1 } } })).lastRun;
  }

  async people(org: string): Promise<PayPerson[]> {
    return (await this.db.payPerson.findMany({ where: { organizationId: org }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })).map(toPerson);
  }

  async savePerson(org: string, { id, ...p }: Omit<PayPerson, 'id'> & { id?: string }, by: string): Promise<PayPerson> {
    const data = { ...p, setup: p.setup ? json(p.setup) : Prisma.DbNull, deductions: json(p.deductions), updatedBy: by };
    return toPerson(id ? await this.db.payPerson.update({ where: { id, organizationId: org }, data }) : await this.db.payPerson.create({ data: { ...data, organizationId: org } }));
  }

  async runs(org: string): Promise<PayRun[]> {
    return (await this.db.payRun.findMany({ where: { organizationId: org }, orderBy: [{ payDate: 'desc' }, { number: 'desc' }] })).map(toRun);
  }

  async run(org: string, id: string): Promise<PayRun | null> {
    const row = await this.db.payRun.findFirst({ where: { id, organizationId: org } });
    return row && toRun(row);
  }

  async addRun(org: string, run: Omit<PayRun, 'id'>): Promise<PayRun> {
    return toRun(await this.db.payRun.create({ data: { ...run, organizationId: org, totals: json(run.totals), warnings: json(run.warnings), approvedAt: when(run.approvedAt), paidAt: when(run.paidAt) } }));
  }

  async updateRun(org: string, id: string, { totals, warnings, approvedAt, paidAt, ...rest }: Partial<PayRun>): Promise<void> {
    await this.db.payRun.update({
      where: { id, organizationId: org },
      data: { ...rest, ...(totals && { totals: json(totals) }), ...(warnings && { warnings: json(warnings) }), approvedAt: when(approvedAt), paidAt: when(paidAt) },
    });
  }

  async checks(org: string, runId: string): Promise<PayCheck[]> {
    return (await this.db.payRunCheck.findMany({ where: { runId, run: { organizationId: org } }, orderBy: [{ name: 'asc' }, { id: 'asc' }] })).map(toCheck);
  }

  async check(org: string, id: string): Promise<PayCheck | null> {
    const row = await this.db.payRunCheck.findFirst({ where: { id, run: { organizationId: org } } });
    return row && toCheck(row);
  }

  async addChecks(_org: string, checks: Omit<PayCheck, 'id'>[]): Promise<void> {
    await this.db.payRunCheck.createMany({ data: checks.map((c) => ({ ...c, hours: json(c.hours), profile: json(c.profile), result: json(c.result) })) });
  }

  async updateCheck(org: string, id: string, { hours, profile, result }: Partial<PayCheck>): Promise<void> {
    await this.db.payRunCheck.update({
      where: { id, run: { organizationId: org } },
      data: { ...(hours && { hours: json(hours) }), ...(profile && { profile: json(profile) }), ...(result && { result: json(result) }) },
    });
  }

  async removeCheck(org: string, id: string): Promise<void> {
    await this.db.payRunCheck.delete({ where: { id, run: { organizationId: org } } });
  }

  async checksInYear(org: string, year: number, statuses: RunStatus[]): Promise<CheckInRun[]> {
    const rows = await this.db.payRunCheck.findMany({
      where: { run: { organizationId: org, status: { in: statuses }, payDate: { gte: `${year}-01-01`, lte: `${year}-12-31` } } },
      include: { run: { select: { payDate: true, number: true, status: true } } },
      orderBy: [{ run: { payDate: 'asc' } }, { run: { number: 'asc' } }, { name: 'asc' }],
    });
    return rows.map((r) => ({ ...toCheck(r), payDate: r.run.payDate, number: r.run.number, status: r.run.status as RunStatus }));
  }

  async log(org: string, action: Parameters<PayrollStore['log']>[1], subject: string, id: string, by: string, fields?: string[]): Promise<void> {
    await this.db.auditTrailEntry.create({ data: { organizationId: org, actionType: action, entityType: subject, entityId: id, userId: by, changes: fields ? json({ fields }) : undefined } });
  }
}

@Injectable()
export class PrismaPayrollStore extends Store {
  constructor(private readonly prisma: PrismaService) {
    super(prisma);
  }

  async change<T>(org: string, work: (store: PayrollStore) => Promise<T>): Promise<T> {
    await this.prisma.payCompany.upsert({ where: { organizationId: org }, create: { organizationId: org }, update: {} });
    return this.prisma.$transaction(
      async (tx) => {
        await tx.payCompany.update({ where: { organizationId: org }, data: { revision: { increment: 1 } } });
        return work(new Store(tx));
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  }
}
