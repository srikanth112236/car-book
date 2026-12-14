import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { MetricsService } from './metrics.service';

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') return next.handle();
    const req: any = context.switchToHttp().getRequest();
    const res: any = context.switchToHttp().getResponse();
    const started = performance.now();
    return next.handle().pipe(
      finalize(() => {
        const route = String(req?.route?.path || req?.originalUrl || req?.url || 'unmatched');
        this.metrics.record(
          String(req?.method || 'UNKNOWN'),
          route,
          Number(res?.statusCode || 500),
          performance.now() - started,
        );
      }),
    );
  }
}
