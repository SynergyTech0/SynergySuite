import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { BankAccountService } from './bank-account.service';
import { BankAccountController } from './bank-account.controller';
import { BankTransactionService } from './bank-transaction.service';
import { BankTransactionController } from './bank-transaction.controller';
import { BankAutoCategorizeService } from './bank-autocat.service';
import { ReconciliationService } from './reconciliation.service';
import { ReconciliationController } from './reconciliation.controller';
import { BankAiController } from './bank-ai.controller';
import { JournalModule } from '../journal/journal.module';
import { AccountModule } from '../account/account.module';
import { TaxClassificationModule } from '../tax-classification/tax-classification.module';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'bank-classification',
    }),
    JournalModule,
    AccountModule,
    TaxClassificationModule,
  ],
  providers: [BankAccountService, BankTransactionService, BankAutoCategorizeService, ReconciliationService],
  controllers: [
    BankAccountController,
    BankTransactionController,
    ReconciliationController,
    BankAiController,
  ],
  exports: [BankAccountService, BankTransactionService, BankAutoCategorizeService, ReconciliationService],
})
export class BankingModule {}
