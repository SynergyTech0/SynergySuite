import { Module } from '@nestjs/common';
import { decryptSecret, encryptSecret } from '../../common/crypto.util';
import { PrismaModule } from '../../prisma/prisma.module';
import { EfileController } from './efile.controller';
import { Filings } from './lib/filings';
import { PrismaEfileStore } from './prisma-store';

@Module({
  imports: [PrismaModule],
  controllers: [EfileController],
  providers: [
    PrismaEfileStore,
    {
      provide: Filings,
      inject: [PrismaEfileStore],
      useFactory: (store: PrismaEfileStore) =>
        new Filings(store, { seal: encryptSecret, open: decryptSecret }, { productionEnabled: process.env.BOOKS_EFILE_PRODUCTION === 'on' }),
    },
  ],
  exports: [Filings],
})
export class EfileModule {}
