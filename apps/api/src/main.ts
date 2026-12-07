import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Logger, LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './http/app.module';
import { ErrorFilter } from './http/error.filter';

export function logLevels(level = process.env.LOG_LEVEL ?? 'log'): LogLevel[] {
  const all: LogLevel[] = ['fatal', 'error', 'warn', 'log', 'debug', 'verbose'];
  return all.slice(0, Math.max(all.indexOf(level as LogLevel), 0) + 1);
}

async function bootstrap() {
  const adapter = new FastifyAdapter({
    // Honour an incoming X-Request-Id (e.g. from a load balancer) or generate one.
    requestIdHeader: 'x-request-id',
    genReqId: () => randomUUID(),
    logger: false,
  });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter, { logger: logLevels() });
  const http = new Logger('HTTP');
  const fastify = app.getHttpAdapter().getInstance();
  fastify.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
  });
  fastify.addHook('onResponse', async (req, reply) => {
    http.log(`[${req.id}] ${req.method} ${req.url} ${reply.statusCode} ${reply.elapsedTime.toFixed(1)}ms`);
  });

  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ErrorFilter());
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173' });
  app.enableShutdownHooks();

  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Fena Orders API')
      .setDescription('Shop + orders admin. Auth is simulated: sign in with an email to get a bearer token.')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build(),
  );
  SwaggerModule.setup('api/docs', app, doc);

  const port = Number(process.env.API_PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  new Logger('Bootstrap').log(`API on http://localhost:${port}/api (docs: /api/docs)`);
}

if (require.main === module) {
  void bootstrap();
}
