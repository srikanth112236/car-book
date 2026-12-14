import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { RedisService } from '../redis/redis.service';
import { QueueService } from '../common/queue/queue.service';

type Check = {
  ok: boolean;
  required: boolean;
  detail: string;
};

function present(...values: Array<string | undefined>): boolean {
  return values.every((value) => Boolean(String(value || '').trim()));
}

function notPlaceholder(value: string | undefined): boolean {
  const v = String(value || '').trim();
  return Boolean(v) && !v.toLowerCase().includes('change-me') && !v.toLowerCase().includes('change_me');
}

function flag(name: string, fallback = false): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

@Injectable()
export class ProductionReadinessService {
  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly redis: RedisService,
    private readonly queue: QueueService,
  ) {}

  async evaluate() {
    const nodeEnv = String(process.env.NODE_ENV || 'development').toLowerCase();
    const isProd = nodeEnv === 'production';

    const mongoOk = this.conn.readyState === 1;
    const redisPing = await this.redis.ping();
    const redisOk = redisPing === 'PONG' || this.redis.ready;
    const requireRedis = flag('REQUIRE_REDIS', isProd);
    const queueStatus = await this.queue.status();
    const queueRequired = requireRedis || flag('BULLMQ_REQUIRED', false);
    const queueOk = !queueRequired || (queueStatus.enabled && queueStatus.workerRunning);
    const parity = (queueStatus as any).parity;
    const parityOk = !queueStatus.enabled || Boolean(parity && parity.missing?.length === 0);
    const parityRequired = queueRequired;

    const fieldKeyOk = notPlaceholder(process.env.FIELD_ENCRYPTION_KEY);
    const jwtOk =
      notPlaceholder(process.env.JWT_ACCESS_SECRET) &&
      notPlaceholder(process.env.JWT_REFRESH_SECRET);
    const mediaOk = notPlaceholder(process.env.MEDIA_SIGNING_SECRET);

    const razorpayKeyId = String(process.env.RAZORPAY_KEY_ID || '');
    const razorpayMode = razorpayKeyId.startsWith('rzp_live_')
      ? 'live'
      : razorpayKeyId.startsWith('rzp_test_')
        ? 'test'
        : 'unconfigured';
    const paymentsConfigured =
      present(process.env.RAZORPAY_KEY_ID, process.env.RAZORPAY_KEY_SECRET) &&
      (!isProd || razorpayMode === 'live');
    const emailProvider = present(process.env.RESEND_API_KEY)
      ? 'resend'
      : present(process.env.SENDGRID_API_KEY)
        ? 'sendgrid'
        : present(process.env.EMAIL_WEBHOOK_URL)
          ? 'webhook'
          : 'none';
    const emailConfigured = emailProvider !== 'none';
    const smsProvider = present(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN, process.env.TWILIO_FROM_NUMBER)
      ? 'twilio'
      : present(process.env.SMS_WEBHOOK_URL)
        ? 'webhook'
        : 'none';
    const smsConfigured = smsProvider !== 'none';
    const telematicsProvider = String(process.env.TELEMATICS_PROVIDER || '').toLowerCase() || 'none';
    const telematicsConfigured = telematicsProvider !== 'none' ||
      present(process.env.TELEMATICS_API_KEY);

    const storageProvider = String(process.env.STORAGE_PROVIDER || 'local').toLowerCase();
    const storageRequiredValue = String(process.env.STORAGE_REQUIRED || '').toLowerCase();
    const storageRequiredProvider = isProd || ['azure', 's3', 'r2'].includes(storageRequiredValue);
    const requiredStorageProvider = isProd ? 'azure' : storageRequiredValue;
    const azureConfigured =
      present(process.env.AZURE_STORAGE_CONNECTION_STRING) ||
      present(process.env.AZURE_STORAGE_ACCOUNT_NAME, process.env.AZURE_STORAGE_ACCOUNT_KEY);
    const objectStorageConfigured =
      requiredStorageProvider === 'azure'
        ? storageProvider === 'azure' && azureConfigured
        : storageProvider === requiredStorageProvider &&
          present(process.env.STORAGE_BUCKET, process.env.STORAGE_ACCESS_KEY, process.env.STORAGE_SECRET_KEY);
    const storageOk = storageRequiredProvider ? objectStorageConfigured : true;

    const checks: Record<string, Check> = {
      mongo: { ok: mongoOk, required: true, detail: mongoOk ? 'connected' : 'disconnected' },
      redis: {
        ok: redisOk,
        required: requireRedis,
        detail: redisOk ? `${redisPing}` : 'not ready',
      },
      queue: {
        ok: queueOk,
        required: queueRequired,
        detail: queueStatus.enabled
          ? 'BullMQ worker active'
          : `BullMQ disabled${queueStatus.error ? `: ${queueStatus.error}` : ''}`,
      },
      schedulerParity: {
        ok: parityOk,
        required: parityRequired,
        detail: parity
          ? parity.missing.length
            ? `missing: ${parity.missing.join(', ')}`
            : `${parity.registered.length}/${parity.expected.length} jobs registered`
          : 'not checked',
      },
      fieldEncryption: {
        ok: fieldKeyOk,
        required: isProd,
        detail: fieldKeyOk ? 'configured' : 'FIELD_ENCRYPTION_KEY missing/placeholder',
      },
      jwtSecrets: {
        ok: jwtOk,
        required: isProd,
        detail: jwtOk ? 'configured' : 'JWT_ACCESS_SECRET/JWT_REFRESH_SECRET missing/placeholder',
      },
      mediaSigning: {
        ok: mediaOk,
        required: isProd,
        detail: mediaOk ? 'configured' : 'MEDIA_SIGNING_SECRET missing/placeholder',
      },
      storage: {
        ok: storageOk,
        required: storageRequiredProvider,
        detail: `${storageProvider}${storageRequiredProvider ? ` (required: ${requiredStorageProvider})` : ''}`,
      },
      payments: {
        ok: paymentsConfigured,
        required: flag('PAYMENTS_REQUIRED', isProd),
        detail: paymentsConfigured
          ? `Razorpay ${razorpayMode}`
          : razorpayMode === 'test'
            ? 'Razorpay test key configured; live key required in production'
            : 'Razorpay keys missing',
      },
      email: {
        ok: emailConfigured,
        required: flag('EMAIL_REQUIRED', false),
        detail: emailConfigured ? `email provider: ${emailProvider}` : 'no email provider',
      },
      sms: {
        ok: smsConfigured,
        required: flag('SMS_REQUIRED', false),
        detail: smsConfigured ? `SMS provider: ${smsProvider}` : 'no SMS provider',
      },
      telematics: {
        ok: telematicsConfigured,
        required: flag('TELEMATICS_REQUIRED', false),
        detail: telematicsConfigured ? `telematics provider: ${telematicsProvider}` : 'no telematics provider',
      },
    };

    const failedRequired = Object.entries(checks)
      .filter(([, check]) => check.required && !check.ok)
      .map(([name]) => name);
    const warnings = Object.entries(checks)
      .filter(([, check]) => !check.required && !check.ok)
      .map(([name, check]) => `${name}: ${check.detail}`);

    return {
      success: failedRequired.length === 0,
      ready: failedRequired.length === 0,
      environment: nodeEnv,
      checks,
      failedRequired,
      warnings,
      timestamp: new Date().toISOString(),
    };
  }
}
