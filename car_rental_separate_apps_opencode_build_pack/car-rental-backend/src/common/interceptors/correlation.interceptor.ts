import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { randomUUID } from 'crypto';

const CORRELATION_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

@Injectable()
export class CorrelationInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const raw = req.headers['x-correlation-id'] as string | undefined;
    const correlationId =
      raw && CORRELATION_ID_RE.test(raw) ? raw : randomUUID();
    req.correlationId = correlationId;
    res.setHeader('x-correlation-id', correlationId);
    const start = Date.now();
    return next.handle().pipe(
      tap(() => {
        const ms = Date.now() - start;
        this.logger.log(
          `[${correlationId}] ${req.method} ${req.url} ${res.statusCode} - ${ms}ms`,
        );
      }),
    );
  }
}
