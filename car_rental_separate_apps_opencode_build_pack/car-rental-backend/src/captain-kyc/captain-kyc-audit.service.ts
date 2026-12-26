import { Injectable, Logger, Optional } from '@nestjs/common';
import { AuditLogService } from '../common/audit/audit-log.service';
import {
  safeKycErrorReason,
  sanitizeKycAuditEntry,
  type CaptainKycAuditEntry,
} from './captain-kyc-redaction';

/**
 * Single write path for captain KYC + privacy self-service audit entries.
 * Enforces the allowlist/redaction rules before calling AuditLogService so no
 * caller can accidentally persist raw DL/RC/bank/UPI values.
 */
@Injectable()
export class CaptainKycAuditService {
  private readonly logger = new Logger(CaptainKycAuditService.name);

  constructor(@Optional() private readonly audit?: AuditLogService) {}

  async write(entry: CaptainKycAuditEntry): Promise<void> {
    const safe = sanitizeKycAuditEntry(entry);
    if (!safe || !this.audit) return;
    try {
      await this.audit.write(safe);
    } catch (error: any) {
      this.logger.warn(`pilot KYC audit write failed: ${safeKycErrorReason(error)}`);
    }
  }
}
