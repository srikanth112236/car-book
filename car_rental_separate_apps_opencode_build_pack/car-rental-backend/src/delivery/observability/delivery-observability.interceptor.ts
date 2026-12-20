import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Observable } from 'rxjs';
import { finalize, tap } from 'rxjs/operators';
import { DeliveryMetricsService } from './delivery-metrics.service';
import { DeliveryTracingService } from './delivery-tracing.service';

export type DeliveryObservabilityScope = 'public' | 'rider' | 'admin' | 'seller' | 'webhook';

const CORRELATION_ID_RE = /^[A-Za-z0-9-]{1,64}$/;
const LONG_ID_SEGMENT_RE = /^[A-Za-z0-9._:-]{16,}$/;

/** Classify a URL path into the delivery observability scope, or null when outside delivery. */
export function resolveDeliveryScope(pathInput: string): DeliveryObservabilityScope | null {
  const path = String(pathInput || '').split('?')[0];
  if (!path) return null;
  if (path === '/api/v1/public/marketplace/delivery' || path.startsWith('/api/v1/public/marketplace/delivery/')) {
    return 'public';
  }
  if (path === '/api/v1/rider' || path.startsWith('/api/v1/rider/')) return 'rider';
  if (
    path === '/api/v1/admin/delivery' ||
    path.startsWith('/api/v1/admin/delivery/') ||
    path === '/api/v1/admin/riders' ||
    path.startsWith('/api/v1/admin/riders/') ||
    path.startsWith('/api/v1/admin/rider-plans') ||
    path.startsWith('/api/v1/admin/rider-payouts')
  ) {
    return 'admin';
  }
  if (path === '/api/v1/seller/delivery' || path.startsWith('/api/v1/seller/delivery/')) return 'seller';
  if (path === '/webhook/delivery' || path.startsWith('/webhook/delivery/')) return 'webhook';
  return null;
}

/**
 * Normalize a path for metric/trace labels so no raw tracking token or job id
 * leaks into labels/traces; uses Express route templates when available.
 */
export function normalizeDeliveryRoute(pathInput: string, routePath?: unknown): string {
  const route = typeof routePath === 'string' ? routePath.trim() : '';
  if (route.startsWith('/') && (route.startsWith('/api/') || route.startsWith('/webhook'))) {
    return route.slice(0, 200);
  }
  const path = String(pathInput || '').split('?')[0] || '/';
  const tokenSafe = path.replace(/\/track\/[^/]+/g, '/track/:token');
  const segments = tokenSafe.split('/').map((segment) => {
    if (!segment) return segment;
    if (segment === ':token' || segment === ':id') return segment;
    if (/^\d+$/.test(segment)) return ':id';
    if (LONG_ID_SEGMENT_RE.test(segment)) return ':id';
    return segment;
  });
  return (segments.join('/') || '/').slice(0, 200);
}

function resolveCompanyId(req: any, responseCompanyId?: string): string | undefined {
  const candidates = [
    req?.user?.companyId,
    req?.deliveryRider?.companyId,
    typeof req?.query?.companyId === 'string' ? req.query.companyId : undefined,
    responseCompanyId,
  ];
  for (const candidate of candidates) {
    const value = String(candidate ?? '').trim();
    if (value) return value.slice(0, 120);
  }
  return undefined;
}

/**
 * Global delivery observability interceptor (Chunk 7.5).
 *
 * For delivery routes only:
 * - reuses/propagates `X-Correlation-Id` (trace id);
 * - records delivery HTTP counters + duration histogram
 *   (`delivery_http_requests_total`, `delivery_http_request_duration_ms`,
 *   `delivery_api_errors_total`);
 * - writes one sanitized `delivery.http` trace span (no query/body/tokens/PII);
 * - never changes handler results or masks errors (finalize only).
 */
@Injectable()
export class DeliveryObservabilityInterceptor implements NestInterceptor {
  constructor(
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly tracing?: DeliveryTracingService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const req: any = http.getRequest();
    const res: any = http.getResponse();
    const rawUrl = String(req?.originalUrl || req?.url || '');
    const path = rawUrl.split('?')[0];
    const scope = resolveDeliveryScope(path);
    if (!scope) return next.handle();
    if (!this.deliveryMetrics && !this.tracing) return next.handle();

    const method = String(req?.method || 'UNKNOWN').toUpperCase();
    const route = normalizeDeliveryRoute(path, req?.route?.path);
    const headerId = String(req?.headers?.['x-correlation-id'] || '').trim();
    const requestCorrelation = String(req?.correlationId || '').trim();
    const traceId =
      (CORRELATION_ID_RE.test(requestCorrelation) && requestCorrelation) ||
      (CORRELATION_ID_RE.test(headerId) && headerId) ||
      randomUUID();
    req.correlationId = traceId;
    try {
      res.setHeader?.('x-correlation-id', traceId);
    } catch {
      /* header set best effort */
    }

    const startedMs = Date.now();
    const startedPerf = performance.now();
    let responseCompanyId: string | undefined;
    const initialCompanyId = resolveCompanyId(req);
    const spanHandle = this.tracing?.startSpan({
      name: 'delivery.http',
      operation: `${method} ${route}`,
      traceId,
      correlationId: traceId,
      ...(initialCompanyId ? { companyId: initialCompanyId } : {}),
      attributes: { method, route, scope },
    });

    return next.handle().pipe(
      tap((data: any) => {
        if (!responseCompanyId && data && typeof data === 'object' && typeof data.companyId === 'string') {
          const value = data.companyId.trim();
          if (value) responseCompanyId = value.slice(0, 120);
        }
      }),
      finalize(() => {
        try {
          const status = Math.max(100, Number(res?.statusCode) || 500);
          const durationMs = Math.max(0, Math.round((performance.now() - startedPerf) * 100) / 100);
          const statusClass = `${Math.floor(status / 100)}xx`;
          this.deliveryMetrics?.inc('delivery_http_requests_total', {
            scope,
            method,
            status: String(status),
            status_class: statusClass,
          });
          this.deliveryMetrics?.observe('delivery_http_request_duration_ms', durationMs, {
            scope,
            method,
          });
          if (status >= 400) {
            this.deliveryMetrics?.inc('delivery_api_errors_total', {
              scope,
              status_class: statusClass,
              error_kind: status >= 500 ? 'server' : 'client',
            });
          }
          if (this.tracing && spanHandle) {
            const companyId = resolveCompanyId(req, responseCompanyId) ?? initialCompanyId;
            this.tracing.finishSpan(spanHandle, {
              status: status >= 500 ? 'error' : 'ok',
              durationMs,
              ...(companyId ? { companyId } : {}),
              attributes: { status, status_class: statusClass },
              now: new Date(startedMs + durationMs),
            });
          }
        } catch {
          /* observability must never break the response */
        }
      }),
    );
  }
}
