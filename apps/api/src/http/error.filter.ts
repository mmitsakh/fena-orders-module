import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiErrorBody } from '@fena/shared';
import { DomainError } from '../domain/errors';

/** One JSON error shape for every failure, with the request id for log correlation. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  catch(exception: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<FastifyRequest>();
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    let body: ApiErrorBody;
    if (exception instanceof DomainError) {
      body = { statusCode: exception.httpStatus, code: exception.code, message: exception.message, details: exception.details };
    } else if (exception instanceof HttpException) {
      const res = exception.getResponse() as any;
      body = {
        statusCode: exception.getStatus(),
        code: res?.code ?? (exception.getStatus() === 404 ? 'NOT_FOUND' : 'HTTP_ERROR'),
        message: res?.message ?? exception.message,
        details: res?.details,
      };
    } else {
      this.logger.error(`[${req.id}] Unhandled error: ${(exception as Error)?.stack ?? exception}`);
      body = { statusCode: 500, code: 'INTERNAL', message: 'Something went wrong' };
    }
    body.requestId = req.id;
    reply.status(body.statusCode).send(body);
  }
}
