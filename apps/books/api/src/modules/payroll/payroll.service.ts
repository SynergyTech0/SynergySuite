import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PayrollRunStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class PayrollService {
  constructor(private readonly prisma: PrismaService) {}

  async list(organizationId: string, options: { status?: PayrollRunStatus; year?: number; limit?: number; offset?: number }) {
    const where: Prisma.PayrollRunWhereInput = {
      organizationId,
      ...(options.status && { status: options.status }),
      ...(options.year && { payDate: { gte: new Date(Date.UTC(options.year, 0, 1)), lt: new Date(Date.UTC(options.year + 1, 0, 1)) } }),
    };
    const [runs, total] = await Promise.all([
      this.prisma.payrollRun.findMany({
        where,
        include: { _count: { select: { paychecks: true } } },
        orderBy: { payDate: 'desc' },
        take: options.limit || 20,
        skip: options.offset || 0,
      }),
      this.prisma.payrollRun.count({ where }),
    ]);
    return { runs, total };
  }

  async get(organizationId: string, id: string) {
    const run = await this.prisma.payrollRun.findFirst({
      where: { id, organizationId },
      include: { paychecks: { include: { employee: { select: { id: true, firstName: true, lastName: true } }, deductions: true, taxes: true } } },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    return run;
  }
}
