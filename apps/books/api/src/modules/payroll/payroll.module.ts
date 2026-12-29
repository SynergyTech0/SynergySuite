import { Module } from '@nestjs/common';
import { decryptSecret, encryptSecret } from '../../common/crypto.util';
import { PrismaModule } from '../../prisma/prisma.module';
import { EfileModule } from '../efile/efile.module';
import { SvcModule } from '../svc/svc.module';
import { SvcService } from '../svc/svc.service';
import { hrFeed } from './hr-feed';
import { payrollJournal } from './lib/journal';
import { Payroll } from './lib/payroll';
import type { Ledger } from './lib/types';
import { PayrollController, PayrollSvcController } from './payroll.controller';
import { PrismaPayrollStore } from './payroll.store';

const ledger = (svc: SvcService): Ledger => ({
  async post(org, { reference, date, description, totals, accounts, label }) {
    const lines = payrollJournal(totals, accounts, label).map((l) => ({ account: l.account, debit: l.debitCents / 100, credit: l.creditCents / 100, description: l.description }));
    const { journalNumber } = await svc.postJournal({ reference, date, description, source: 'PAYROLL', organizationId: org, lines });
    return journalNumber;
  },
});

@Module({
  imports: [PrismaModule, EfileModule, SvcModule],
  controllers: [PayrollController, PayrollSvcController],
  providers: [
    PrismaPayrollStore,
    {
      provide: Payroll,
      inject: [PrismaPayrollStore, SvcService],
      useFactory: (store: PrismaPayrollStore, svc: SvcService) => new Payroll(store, { seal: encryptSecret, open: decryptSecret }, hrFeed(), ledger(svc)),
    },
  ],
})
export class PayrollModule {}
