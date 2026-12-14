import { BadRequestException, Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { TenantApiKey, TenantApiKeyDocument } from './schemas/tenant-api-key.schema';
import { TenantWebhook, TenantWebhookDocument } from './schemas/tenant-webhook.schema';
import { EventsService, DomainEvent } from '../events/events.service';

@Injectable()
export class IntegrationsService implements OnApplicationBootstrap {
  constructor(
    @InjectModel(TenantApiKey.name) private apiKeys: Model<TenantApiKeyDocument>,
    @InjectModel(TenantWebhook.name) private webhooks: Model<TenantWebhookDocument>,
    private readonly events: EventsService,
  ) {}

  onApplicationBootstrap() {
    // The persistent outbox worker owns delivery. Keep the old live path only
    // as an explicit debugging switch so webhooks are never delivered twice.
    if (String(process.env.OUTBOX_LIVE_DELIVERY || '').toLowerCase() === 'true') {
      this.events.subscribe('*', (event) => this.deliver(event));
    }
  }

  private readonly allowedScopes = new Set([
    'read',
    'bookings:read', 'bookings:write',
    'vehicles:read', 'vehicles:write',
    'customers:read', 'customers:write',
    'invoices:read', 'invoices:write',
    'payments:read', 'payments:write',
    'reports:read',
  ]);

  async createApiKey(companyId: string, actor: string, dto: { name?: string; scopes?: string[] }) {
    const name = String(dto?.name || 'Integration key').trim().slice(0, 80);
    const requested = Array.isArray(dto?.scopes) ? dto.scopes.map(String) : ['read'];
    const scopes = requested.filter((scope) => this.allowedScopes.has(scope));
    if (requested.includes('*')) throw new BadRequestException('Wildcard API-key scope is not allowed; choose explicit scopes');
    if (!scopes.length) throw new BadRequestException('At least one valid API-key scope is required');
    const raw = `wh_live_${crypto.randomBytes(24).toString('base64url')}`;
    const prefix = raw.slice(0, 16);
    const keyHash = crypto.createHash('sha256').update(raw).digest('hex');
    const doc = await this.apiKeys.create({
      companyId,
      name,
      prefix,
      keyHash,
      scopes: scopes.slice(0, 20),
      active: true,
      createdBy: actor,
    });
    return { id: String(doc._id), name: doc.name, prefix, key: raw, scopes: doc.scopes, createdAt: (doc as any).createdAt };
  }

  async providerGates() {
    return {
      email: {
        configured: Boolean(process.env.RESEND_API_KEY || process.env.SENDGRID_API_KEY || process.env.EMAIL_WEBHOOK_URL),
        provider: process.env.RESEND_API_KEY ? 'Resend' : process.env.SENDGRID_API_KEY ? 'SendGrid' : process.env.EMAIL_WEBHOOK_URL ? 'Email webhook' : null,
      },
      sms: {
        configured: Boolean(process.env.SMS_WEBHOOK_URL || (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER)),
        provider: process.env.SMS_WEBHOOK_URL ? 'SMS webhook' : process.env.TWILIO_ACCOUNT_SID ? 'Twilio' : null,
      },
      whatsapp: {
        configured: Boolean(process.env.WHATSAPP_WEBHOOK_URL || (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID)),
        provider: process.env.WHATSAPP_WEBHOOK_URL ? 'WhatsApp webhook' : process.env.WHATSAPP_TOKEN ? 'Meta WhatsApp Cloud API' : null,
        verifyTokenConfigured: Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN),
      },
      push: {
        configured: Boolean(process.env.PUSH_WEBHOOK_URL || process.env.PUSH_KEY),
        provider: process.env.PUSH_WEBHOOK_URL ? 'Push webhook' : process.env.PUSH_KEY ? 'Expo Push' : null,
      },
      inApp: { configured: true, provider: 'in-app' },
    };
  }

  async listApiKeys(companyId: string) {
    return this.apiKeys.find({ companyId })
      .select('name prefix scopes active createdBy lastUsedAt usageCount lastUsedIp lastUsedPath lastUsedMethod createdAt expiresAt rotatedFromId replacementId')
      .sort({ createdAt: -1 }).lean();
  }

  async rotateApiKey(companyId: string, actor: string, id: string, graceHours = 24) {
    const old: any = await this.apiKeys.findOne({ _id: id, companyId, active: true });
    if (!old) throw new NotFoundException('Active API key not found');
    const raw = `wh_live_${crypto.randomBytes(24).toString('base64url')}`;
    const prefix = raw.slice(0, 16);
    const keyHash = crypto.createHash('sha256').update(raw).digest('hex');
    const hours = Math.min(Math.max(Number(graceHours) || 24, 1), 168);
    const expiresAt = new Date(Date.now() + hours * 3600_000);
    const replacement = await this.apiKeys.create({
      companyId,
      name: old.name,
      prefix,
      keyHash,
      scopes: old.scopes,
      active: true,
      createdBy: actor,
      rotatedFromId: String(old._id),
    });
    old.expiresAt = expiresAt;
    old.replacementId = String(replacement._id);
    await old.save();
    return {
      id: String(replacement._id),
      name: replacement.name,
      prefix,
      key: raw,
      scopes: replacement.scopes,
      replacesPrefix: old.prefix,
      oldKeyExpiresAt: expiresAt,
      graceHours: hours,
    };
  }

  async revokeApiKey(companyId: string, id: string) {
    const doc = await this.apiKeys.findOneAndUpdate(
      { _id: id, companyId },
      { $set: { active: false } },
      { new: true },
    );
    if (!doc) throw new NotFoundException('API key not found');
    return { success: true, id: String(doc._id) };
  }

  async authenticate(rawKey: string, meta?: { ip?: string; path?: string; method?: string }): Promise<any | null> {
    if (!rawKey) return null;
    const keyHash = crypto.createHash('sha256').update(String(rawKey)).digest('hex');
    const doc = await this.apiKeys.findOne({
      keyHash,
      active: true,
      $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: new Date() } }],
    }).lean();
    if (!doc) return null;
    await this.apiKeys.updateOne(
      { _id: doc._id },
      {
        $set: {
          lastUsedAt: new Date(),
          lastUsedIp: meta?.ip ? String(meta.ip).slice(0, 80) : undefined,
          lastUsedPath: meta?.path ? String(meta.path).slice(0, 200) : undefined,
          lastUsedMethod: meta?.method ? String(meta.method).slice(0, 12) : undefined,
        },
        $inc: { usageCount: 1 },
      },
    );
    return doc;
  }

  async createWebhook(companyId: string, actor: string, dto: { url?: string; events?: string[]; secret?: string }) {
    const url = String(dto?.url || '').trim();
    if (!/^https:\/\//i.test(url)) throw new BadRequestException('Webhook URL must use HTTPS');
    const secret = String(dto?.secret || `whsec_${crypto.randomBytes(24).toString('base64url')}`).trim();
    const doc = await this.webhooks.create({
      companyId,
      url,
      events: Array.isArray(dto?.events) && dto.events.length ? dto.events.slice(0, 30) : ['*'],
      secret,
      active: true,
      createdBy: actor,
    });
    return { id: String(doc._id), url: doc.url, events: doc.events, secret, active: true };
  }

  async listWebhooks(companyId: string) {
    return this.webhooks.find({ companyId }).select('-secret').sort({ createdAt: -1 }).lean();
  }

  async removeWebhook(companyId: string, id: string) {
    const doc = await this.webhooks.findOneAndDelete({ _id: id, companyId });
    if (!doc) throw new NotFoundException('Webhook not found');
    return { success: true, id: String(doc._id) };
  }

  async testWebhook(companyId: string, id: string) {
    const hook: any = await this.webhooks.findOne({ _id: id, companyId }).lean();
    if (!hook) throw new NotFoundException('Webhook not found');
    const payload = { id: `test:${Date.now()}`, type: 'webhook.test', companyId, at: new Date().toISOString(), payload: { test: true } };
    const result = await this.deliverTo(hook, payload);
    return { success: result.ok, status: result.status, error: result.error };
  }

  private async deliver(event: DomainEvent) {
    try {
      const hooks: any[] = await this.webhooks.find({
        companyId: event.companyId,
        active: true,
        $or: [{ events: '*' }, { events: event.type }],
      }).lean();
      await Promise.all(hooks.map((hook) => this.deliverTo(hook, event)));
    } catch {
      // Delivery is best-effort; never break the domain event bus.
    }
  }

  private async deliverTo(hook: any, event: any): Promise<{ ok: boolean; status?: number; error?: string }> {
    const body = JSON.stringify(event);
    const signature = crypto.createHmac('sha256', hook.secret).update(body).digest('hex');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(hook.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-wheelhouse-event': String(event.type || 'test'),
          'x-wheelhouse-signature': signature,
        },
        body,
        signal: controller.signal,
      });
      clearTimeout(timer);
      const ok = res.ok;
      await this.webhooks.updateOne(
        { _id: hook._id },
        { $set: { lastStatus: ok ? 'delivered' : `failed_${res.status}`, lastDeliveredAt: new Date(), lastError: ok ? undefined : `HTTP ${res.status}` } },
      );
      return { ok, status: res.status };
    } catch (err: any) {
      const message = err?.name === 'AbortError' ? 'timeout' : String(err?.message || 'delivery failed');
      await this.webhooks.updateOne(
        { _id: hook._id },
        { $set: { lastStatus: 'failed', lastError: message } },
      ).catch(() => null);
      return { ok: false, error: message };
    }
  }
}
