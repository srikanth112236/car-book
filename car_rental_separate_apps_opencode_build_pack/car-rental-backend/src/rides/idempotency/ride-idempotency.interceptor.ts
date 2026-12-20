import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, defer, from, of, throwError } from 'rxjs';
import { catchError, mergeMap, switchMap } from 'rxjs/operators';
import { RIDES_HEADERS } from '../contracts/ride-contract-headers';
import {
  RideIdempotencyService,
} from './ride-idempotency.service';
import { normalizeRideIdempotencyKey } from './ride-idempotency.rules';

export const RIDE_IDEMPOTENCY_REPLAYED_HEADER = 'Idempotency-Replayed';

interface OwnerOutcome {
  keyHash: string;
  leaseToken: string;
  scope: string;
  requestHash: string;
  method: string;
  path: string;
  companyId?: string;
  actorId?: string;
}

function headerValue(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.length ? String(value[0]) : undefined;
  return value === undefined || value === null ? undefined : String(value);
}

function extractPath(req: any): string {
  const raw = String(req?.originalUrl ?? req?.url ?? req?.path ?? '/');
  const path = raw.split('?')[0] || '/';
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

/**
 * Rides Idempotency-Key interceptor (contract: required on money/state
 * mutations). Stores/replays in `ride_idempotency_keys` via RideIdempotencyService.
 */
@Injectable()
export class RideIdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly idempotency: RideIdempotencyService) {}

  private async finishWithError(outcome: OwnerOutcome, err: any): Promise<void> {
    if (err instanceof HttpException) {
      const status = err.getStatus();
      if (status < 500) {
        await this.idempotency
          .complete({
            keyHash: outcome.keyHash,
            leaseToken: outcome.leaseToken,
            statusCode: status,
            body: err.getResponse(),
            isError: true,
          })
          .catch(() => false);
        return;
      }
    }
    await this.idempotency.release({ keyHash: outcome.keyHash, leaseToken: outcome.leaseToken }).catch(() => false);
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req: any = http.getRequest();
    const res: any = http.getResponse();

    let key: string;
    try {
      const header =
        headerValue(req?.headers?.['idempotency-key']) ??
        headerValue(req?.headers?.[RIDES_HEADERS.idempotencyKey]) ??
        headerValue(req?.headers?.['Idempotency-Key']);
      key = normalizeRideIdempotencyKey(header);
    } catch (err) {
      return throwError(() => err);
    }

    const method = String(req?.method || 'POST').toUpperCase();
    const path = extractPath(req);
    const companyIdRaw =
      req?.user?.companyId ??
      req?.deliveryRider?.companyId ??
      req?.rideCustomer?.companyId ??
      req?.query?.companyId ??
      (req?.body && typeof req.body.companyId === 'string' ? req.body.companyId : undefined);
    const companyId =
      companyIdRaw !== undefined && companyIdRaw !== null && String(companyIdRaw).trim()
        ? String(companyIdRaw).trim()
        : undefined;
    const actorRaw =
      req?.user?.sub ??
      req?.user?.id ??
      req?.user?._id ??
      req?.deliveryRider?.riderId ??
      req?.deliveryRider?.userId ??
      req?.rideCustomer?.customerId ??
      req?.rideCustomer?.userId;
    const actorId = actorRaw !== undefined && actorRaw !== null && String(actorRaw).trim() ? String(actorRaw).trim() : undefined;

    return defer(() =>
      from(
        this.idempotency.begin({
          method,
          path,
          key,
          query: req?.query ?? {},
          body: req?.body ?? null,
          companyId,
          actorId,
        }),
      ),
    ).pipe(
      switchMap((outcome) => {
        if (!outcome.owner) {
          if (res && typeof res.setHeader === 'function') {
            res.setHeader(RIDE_IDEMPOTENCY_REPLAYED_HEADER, 'true');
          }
          if (res && typeof res.status === 'function' && outcome.statusCode) {
            res.status(outcome.statusCode);
          }
          if (outcome.isError) {
            const statusCode = Number(outcome.statusCode) || 400;
            return throwError(
              () =>
                new HttpException(
                  outcome.body ?? { statusCode, message: 'Idempotent error response replay' },
                  statusCode,
                ),
            );
          }
          return of(outcome.body ?? null);
        }

        const owner: OwnerOutcome = {
          keyHash: outcome.keyHash,
          leaseToken: outcome.leaseToken as string,
          scope: '',
          requestHash: '',
          method,
          path,
          companyId,
          actorId,
        };
        if (res && typeof res.setHeader === 'function') {
          res.setHeader(RIDE_IDEMPOTENCY_REPLAYED_HEADER, 'false');
        }
        return next.handle().pipe(
          mergeMap(async (body) => {
            const statusCode = Number(res?.statusCode) || 200;
            await this.idempotency.complete({
              keyHash: owner.keyHash,
              leaseToken: owner.leaseToken,
              statusCode,
              body,
            });
            return body;
          }),
          catchError((err) => from(this.finishWithError(owner, err)).pipe(mergeMap(() => throwError(() => err)))),
        );
      }),
    );
  }
}
