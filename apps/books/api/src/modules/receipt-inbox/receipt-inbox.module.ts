import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ExpenseModule } from '../expense/expense.module';
import { ReceiptFeedController } from './receipt-feed.controller';
import { ReceiptInboxController } from './receipt-inbox.controller';
import { ReceiptInboxService } from './receipt-inbox.service';

@Module({
  imports: [PrismaModule, ExpenseModule],
  controllers: [ReceiptInboxController, ReceiptFeedController],
  providers: [ReceiptInboxService],
  exports: [ReceiptInboxService],
})
export class ReceiptInboxModule {}
