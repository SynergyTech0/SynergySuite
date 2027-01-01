import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { TaxLibraryModule } from '../tax-library/tax-library.module';
import { TaxAiController } from './tax-ai.controller';
import { TaxAiService } from './tax-ai.service';

@Module({
  imports: [PrismaModule, TaxLibraryModule],
  controllers: [TaxAiController],
  providers: [TaxAiService],
})
export class TaxAiModule {}
