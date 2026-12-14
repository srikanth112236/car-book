import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { AuditLogService } from '../audit/audit-log.service';

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
const SKIP_PREFIXES = ['/auth', '/media', '/uploads', '/webhook', '/health', '/public/track'];

/**
 * Baseline audit coverage for mutating HTTP calls. Handlers may add richer
 * domain audit entries; this interceptor guarantees that every mutation is
 * attributable to an actor without storing request/response bodies.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly audit: AuditLogService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const req: any = context.switchToHttp().getRequest();
    const method = String(req?.method || '').toUpperCase();
    const path = String(req?.route?.path || req?.originalUrl || req?.url || '');
    const user = req?.user;
    if (!MUTATING.has(method) || !user?.companyId || SKIP_PREFIXES.some((p) => path.startsWith(p))) {
      return next.handle();
    }
    return next.handle().pipe(
      tap({
        next: (result: any) => {
          const entityId =
            result?._id ? String(result._id) :
            result?.id ? String(result.id) :
            req?.params?.id ? String(req.params.id) : undefined;
          void this.audit.write({
            companyId: user.companyId,
            branchId: user.activeBranchId && user.activeBranchId !== 'all' ? user.activeBranchId : undefined,
            actorId: user.sub,
            action: `http.${method.toLowerCase()}`,
            entity: String(req?.route?.path || path).slice(0, 160),
            entityId,
            after: { statusCode: context.switchToHttp().getResponse()?.statusCode },
          });
        },
      }),
    );
  }
}
