import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { DELIVERY_API_VERSION, DELIVERY_HEADERS } from '../contracts/contract-headers';

/** Echoes the delivery API version header on every delivery admin response. */
@Injectable()
export class DeliveryContractHeadersInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const res = context.switchToHttp().getResponse();
    if (res && typeof res.setHeader === 'function' && !res.getHeader?.(DELIVERY_HEADERS.apiVersion)) {
      res.setHeader(DELIVERY_HEADERS.apiVersion, DELIVERY_API_VERSION);
    }
    return next.handle();
  }
}
