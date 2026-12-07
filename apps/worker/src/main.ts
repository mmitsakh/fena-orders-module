import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DomainModule } from '@fena/api';
import { WorkerService } from './worker.service';

@Module({ imports: [DomainModule], providers: [WorkerService] })
class WorkerModule {}

async function bootstrap() {
  const level = process.env.LOG_LEVEL ?? 'log';
  const all = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'] as const;
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: [...all.slice(0, Math.max(all.indexOf(level as (typeof all)[number]), 0) + 1)],
  });
  app.enableShutdownHooks();
  new Logger('Worker').log('Worker started');
}

void bootstrap();
