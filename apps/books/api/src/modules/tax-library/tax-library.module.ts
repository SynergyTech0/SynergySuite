import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { TaxLibraryClient } from './tax-library.client';
import { TaxLibraryController } from './tax-library.controller';
import { TaxLibraryService } from './tax-library.service';

@Module({
  imports: [PrismaModule],
  controllers: [TaxLibraryController],
  providers: [TaxLibraryClient, TaxLibraryService],
  exports: [TaxLibraryClient],
})
export class TaxLibraryModule {}
