import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ExpenseModule } from '../expense/expense.module';
import { ReceiptInboxController } from './receipt-inbox.controller';
import { ReceiptInboxService } from './receipt-inbox.service';

@Module({
  imports: [PrismaModule, ExpenseModule],
  controllers: [ReceiptInboxController],
  providers: [ReceiptInboxService],
})
export class ReceiptInboxModule {}
