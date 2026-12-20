import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, defer, from, of, throwError } from 'rxjs';
import { catchError, mergeMap, switchMap } from 'rxjs/operators';
import { DELIVERY_HEADERS } from '../contracts/contract-headers';
import {
  DeliveryIdempotencyService,
  buildDeliveryRequestScope,
  hashDeliveryRequestPayload,
  normalizeDeliveryIdempotencyKey,
} from './delivery-idempotency.service';

export const DELIVERY_IDEMPOTENCY_REPLAYED_HEADER = 'Idempotency-Replayed';

interface OwnerOutcome {
  keyHash: string;
  leaseToken: string;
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
 * Delivery Idempotency-Key middleware/interceptor (Chunk 2.6).
 *
 * Requires and validates `Idempotency-Key` (contract pattern 8-128 chars),
 * hashes it with the request scope (method + path + tenant/actor) and the
 * request payload, then:
 *  - first request: executes the handler and stores the response status/body
 *    (including deterministic 4xx errors) for the TTL window;
 *  - duplicate request (same key + same payload): returns the stored response
 *    without invoking the handler again (`Idempotency-Replayed: true`);
 *  - concurrent duplicate: waits briefly for the in-flight owner and replays
 *    its response, or returns 409 `IDEMPOTENCY_IN_PROGRESS`;
 *  - same key with a different payload/scope: 409 `IDEMPOTENCY_KEY_REUSED`;
 *  - 5xx/unknown handler failure: releases the reservation so the client can
 *    retry safely.
 */
@Injectable()
export class DeliveryIdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly idempotency: DeliveryIdempotencyService) {}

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
    await this.idempotency
      .release({ keyHash: outcome.keyHash, leaseToken: outcome.leaseToken })
      .catch(() => false);
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const req: any = http.getRequest();
    const res: any = http.getResponse();

    let key: string;
    try {
      const header =
        headerValue(req?.headers?.['idempotency-key']) ??
        headerValue(req?.headers?.[DELIVERY_HEADERS.idempotencyKey]) ??
        headerValue(req?.headers?.['Idempotency-Key']);
      key = normalizeDeliveryIdempotencyKey(header);
    } catch (err) {
      return throwError(() => err);
    }

    const method = String(req?.method || 'POST').toUpperCase();
    const path = extractPath(req);
    const companyIdRaw =
      req?.user?.companyId ??
      req?.deliveryRider?.companyId ??
      req?.query?.companyId ??
      (req?.body && typeof req.body.companyId === 'string' ? req.body.companyId : undefined);
    const companyId = companyIdRaw !== undefined && companyIdRaw !== null && String(companyIdRaw).trim()
      ? String(companyIdRaw).trim()
      : undefined;
    const actorRaw =
      req?.user?.sub ??
      req?.user?.id ??
      req?.user?._id ??
      req?.deliveryRider?.riderId ??
      req?.deliveryRider?.userId;
    const actorId = actorRaw !== undefined && actorRaw !== null && String(actorRaw).trim()
      ? String(actorRaw).trim()
      : undefined;
    const scope = buildDeliveryRequestScope({ method, path, companyId, actorId });
    const requestHash = hashDeliveryRequestPayload({ query: req?.query ?? {}, body: req?.body ?? null });

    return defer(() =>
      from(
        this.idempotency.begin({
          scope,
          key,
          requestHash,
          method,
          path,
          companyId,
          actorId,
        }),
      ),
    ).pipe(
      switchMap((outcome) => {
        if (!outcome.owner) {
          if (res && typeof res.setHeader === 'function') {
            res.setHeader(DELIVERY_IDEMPOTENCY_REPLAYED_HEADER, 'true');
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
        };
        if (res && typeof res.setHeader === 'function') {
          res.setHeader(DELIVERY_IDEMPOTENCY_REPLAYED_HEADER, 'false');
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
          catchError((err) =>
            from(this.finishWithError(owner, err)).pipe(mergeMap(() => throwError(() => err))),
          ),
        );
      }),
    );
  }
}
