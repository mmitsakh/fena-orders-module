import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { configFromEnv } from './config';
import { Domain } from './domain';
import { PrismaStore } from './infra/prisma-store';
import { systemClock } from './ports';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}

/** Wires the domain to Postgres. Shared by the API and the worker. */
@Global()
@Module({
  providers: [
    PrismaService,
    {
      provide: Domain,
      inject: [PrismaService],
      useFactory: (prisma: PrismaService) =>
        new Domain({ store: new PrismaStore(prisma), clock: systemClock, config: configFromEnv() }),
    },
  ],
  exports: [Domain, PrismaService],
})
export class DomainModule {}
