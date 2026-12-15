import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import webpush from 'web-push';
import {
  PlatformMessagingConfig,
  PlatformMessagingConfigDocument,
} from './schemas/platform-messaging-config.schema';
import { decryptValue, encryptValue } from '../common/security/field-encryption';
import { AuditLogService } from '../common/audit/audit-log.service';

const KEY = 'web-push';

@Injectable()
export class PlatformMessagingService {
  private readonly logger = new Logger(PlatformMessagingService.name);

  constructor(
    @InjectModel(PlatformMessagingConfig.name)
    private readonly model: Model<PlatformMessagingConfigDocument>,
    private readonly auditLog: AuditLogService,
  ) {}

  private envKeys() {
    return {
      publicKey:
        process.env.WEB_PUSH_VAPID_PUBLIC_KEY || process.env.VAPID_PUBLIC_KEY || '',
      privateKey:
        process.env.WEB_PUSH_VAPID_PRIVATE_KEY || process.env.VAPID_PRIVATE_KEY || '',
      subject:
        process.env.WEB_PUSH_VAPID_SUBJECT ||
        process.env.VAPID_SUBJECT ||
        process.env.WEB_URL ||
        'mailto:no-reply@wheelhouse.local',
    };
  }

  async status() {
    const doc: any = await this.model.findOne({ key: KEY }).lean();
    if (doc?.enabled && doc.publicKey && doc.privateKeyEnc) {
      return {
        configured: true,
        source: 'database',
        publicKey: doc.publicKey,
        subject: doc.subject || null,
        generatedAt: doc.generatedAt || null,
        updatedBy: doc.updatedBy || null,
      };
    }
    const env = this.envKeys();
    return {
      configured: Boolean(env.publicKey && env.privateKey),
      source: env.publicKey && env.privateKey ? 'environment' : 'none',
      publicKey: env.publicKey || null,
      subject: env.publicKey ? env.subject : null,
      generatedAt: null,
      updatedBy: null,
    };
  }

  async resolveWebPushKeys(): Promise<{
    publicKey: string;
    privateKey: string;
    subject: string;
    source: 'database' | 'environment' | 'none';
  }> {
    const doc: any = await this.model.findOne({ key: KEY }).lean();
    if (doc?.enabled && doc.publicKey && doc.privateKeyEnc) {
      const privateKey = String(decryptValue(doc.privateKeyEnc) || '');
      if (privateKey) {
        return {
          publicKey: String(doc.publicKey),
          privateKey,
          subject: String(doc.subject || this.envKeys().subject),
          source: 'database',
        };
      }
    }
    const env = this.envKeys();
    return { ...env, source: env.publicKey && env.privateKey ? 'environment' : 'none' };
  }

  async generateKeys(actor: string, subjectInput?: string) {
    const subject = String(subjectInput || this.envKeys().subject || '').trim();
    if (!/^(mailto:|https:)/i.test(subject)) {
      throw new BadRequestException('VAPID subject must be a mailto: or https: address');
    }
    const keys = webpush.generateVAPIDKeys();
    if (!keys?.publicKey || !keys?.privateKey) {
      throw new BadRequestException('Could not generate VAPID keys');
    }
    const now = new Date();
    await this.model.findOneAndUpdate(
      { key: KEY },
      {
        $set: {
          key: KEY,
          enabled: true,
          publicKey: keys.publicKey,
          privateKeyEnc: encryptValue(keys.privateKey),
          subject,
          generatedAt: now,
          updatedBy: actor,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await this.auditLog.write({
      companyId: 'platform_global',
      actorId: actor,
      action: 'messaging.vapid_generated',
      entity: 'platform_messaging_config',
      entityId: KEY,
      after: { subject, generatedAt: now },
    });
    this.logger.log('Generated new Web Push VAPID keys');
    return this.status();
  }

  async disable(actor: string) {
    await this.model.findOneAndUpdate(
      { key: KEY },
      { $set: { enabled: false, updatedBy: actor } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await this.auditLog.write({
      companyId: 'platform_global',
      actorId: actor,
      action: 'messaging.vapid_disabled',
      entity: 'platform_messaging_config',
      entityId: KEY,
      after: { enabled: false },
    });
    return this.status();
  }
}
