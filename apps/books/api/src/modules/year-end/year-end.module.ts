import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AccountModule } from '../account/account.module';
import { BankingModule } from '../banking/banking.module';
import { EfileModule } from '../efile/efile.module';
import { JournalModule } from '../journal/journal.module';
import { ReceiptInboxModule } from '../receipt-inbox/receipt-inbox.module';
import { TaxLibraryModule } from '../tax-library/tax-library.module';
import { VendorModule } from '../vendor/vendor.module';
import { ReceiptReaderService } from './receipt-reader.service';
import { ReceiptReadingController, YearEndController } from './year-end.controller';
import { YearEndService } from './year-end.service';

@Module({
  imports: [PrismaModule, AccountModule, BankingModule, EfileModule, JournalModule, ReceiptInboxModule, TaxLibraryModule, VendorModule],
  controllers: [YearEndController, ReceiptReadingController],
  providers: [YearEndService, ReceiptReaderService],
})
export class YearEndModule {}
