import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLog, AuditLogDocument } from '../schemas/audit-log.schema';

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);
  constructor(@InjectModel(AuditLog.name) private model: Model<AuditLogDocument>) {}

  /** Append-only write. Never update existing entries. */
  async write(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity?: string;
    entityId?: string;
    before?: any;
    after?: any;
  }): Promise<void> {
    try {
      await this.model.create({
        companyId: entry.companyId,
        actorId: entry.actorId,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ? String(entry.entityId) : undefined,
        before: entry.before,
        after: entry.after,
        at: new Date(),
      });
    } catch (e: any) {
      this.logger.warn(`audit write failed: ${e?.message}`);
    }
  }
}
