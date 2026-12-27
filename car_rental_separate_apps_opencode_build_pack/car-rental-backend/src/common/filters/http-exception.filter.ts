import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { captureBackendException } from '../observability/sentry';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { correlationId?: string }>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    let code = 'INTERNAL_ERROR';
    let conflicts: unknown = undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse() as any;
      if (typeof res === 'string') {
        message = res;
        code = HttpStatus[status] ?? code;
      } else if (res && typeof res === 'object') {
        const statusLabel = HttpStatus[status];
        code = res.code ?? res.error ?? statusLabel ?? code;
        message = res.message ?? res.error ?? statusLabel ?? message;
        conflicts = res.conflicts ?? res.details ?? undefined;
      } else {
        const statusLabel = HttpStatus[status];
        code = statusLabel ?? code;
        message = statusLabel ?? message;
      }
    } else if (exception instanceof Error) {
      this.logger.error(exception.stack);
      const errStr = exception.message || '';
      if (/E11000|duplicate key/i.test(errStr)) {
        status = HttpStatus.CONFLICT;
        code = 'DUPLICATE_ENTRY';

        // Extract specific duplicate field and value from MongoDB error string
        let dupField: string | null = null;
        let dupValue: string | null = null;

        const dupKeyMatch = errStr.match(/dup key:\s*\{([^}]+)\}/);
        if (dupKeyMatch) {
          const rawPairs = dupKeyMatch[1].split(',');
          const entries: [string, string][] = [];
          for (const rawPair of rawPairs) {
            const colonIdx = rawPair.indexOf(':');
            if (colonIdx > -1) {
              const k = rawPair.slice(0, colonIdx).trim().replace(/^['"]|['"]$/g, '');
              const v = rawPair.slice(colonIdx + 1).trim().replace(/^['"]|['"]$/g, '');
              if (k) entries.push([k, v]);
            }
          }
          const nonCompany = entries.find(([k]) => k !== 'companyId');
          if (nonCompany) {
            dupField = nonCompany[0];
            dupValue = nonCompany[1];
          } else if (entries.length > 0) {
            dupField = entries[0][0];
            dupValue = entries[0][1];
          }
        }

        if (!dupField) {
          const fieldMatch = errStr.match(/index:\s*([^\s]+)/);
          if (fieldMatch) {
            const indexName = fieldMatch[1];
            const parts = indexName.split('_').filter((p) => p !== '1' && p !== '-1' && p !== 'companyId');
            dupField = parts.length > 0 ? parts[0] : indexName.replace(/_1$/, '');
          }
        }

        if (dupField) {
          message = `A record with duplicate '${dupField}' (${dupValue || 'existing value'}) already exists.`;
          conflicts = { field: dupField, value: dupValue };
        } else {
          message = 'A record with these details already exists.';
        }
      } else if (/Cast to ObjectId/i.test(errStr)) {
        status = HttpStatus.BAD_REQUEST;
        message = 'Invalid record reference ID provided.';
        code = 'INVALID_ID';
      } else {
        message = 'Unable to process your request at this time. Please check your inputs and try again.';
      }
    }

    this.logger.error(
      `[${request.correlationId ?? '-'}] ${request.method} ${request.url} -> ${status}`,
    );

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      captureBackendException(exception, {
        status,
        method: request.method,
        path: request.url,
        correlationId: request.correlationId,
      });
    }

    response.status(status).json({
      success: false,
      statusCode: status,
      code,
      message,
      ...(conflicts !== undefined ? { conflicts } : {}),
      correlationId: request.correlationId,
      path: request.url,
      timestamp: new Date().toISOString(),
    });
  }
}
