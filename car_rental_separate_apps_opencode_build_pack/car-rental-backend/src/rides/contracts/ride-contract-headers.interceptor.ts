import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { RIDES_API_VERSION, RIDES_HEADERS } from './ride-contract-headers';

/** Echoes X-API-Version on rides responses (X-Correlation-Id is set by the global CorrelationInterceptor). */
@Injectable()
export class RideContractHeadersInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const res = context.switchToHttp().getResponse();
    if (res && typeof res.setHeader === 'function' && !res.getHeader?.(RIDES_HEADERS.apiVersion)) {
      res.setHeader(RIDES_HEADERS.apiVersion, RIDES_API_VERSION);
    }
    return next.handle();
  }
}
