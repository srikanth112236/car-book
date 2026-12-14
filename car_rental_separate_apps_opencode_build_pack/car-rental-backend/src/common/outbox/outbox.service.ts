import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { OutboxEvent, OutboxEventDocument } from './outbox-event.schema';
import { TenantWebhook, TenantWebhookDocument } from '../../settings/schemas/tenant-webhook.schema';

@Injectable()
export class OutboxService {
  private readonly logger = new Logger(OutboxService.name);

  constructor(
    @InjectModel(OutboxEvent.name) private readonly events: Model<OutboxEventDocument>,
    @InjectModel(TenantWebhook.name) private readonly webhooks: Model<TenantWebhookDocument>,
  ) {}

  async enqueue(event: { id: string; type: string; companyId: string; payload?: any }) {
    try {
      await this.events.updateOne(
        { eventId: event.id },
        {
          $setOnInsert: {
            eventId: event.id,
            type: event.type,
            companyId: event.companyId,
            payload: event.payload ?? {},
            status: 'pending',
            availableAt: new Date(),
            attempts: 0,
          },
        },
        { upsert: true },
      );
    } catch (err: any) {
      this.logger.warn(`Outbox enqueue failed: ${err.message}`);
    }
  }

  async markPublished(eventId: string) {
    await this.events.updateOne(
      { eventId },
      { $set: { status: 'published', publishedAt: new Date(), lockedAt: undefined } },
    );
  }

  async markFailed(eventId: string, error: string, deliveryResults?: Record<string, any>[]) {
    const event: any = await this.events.findOne({ eventId }).lean();
    // attempts counts FAILURES only: the claim no longer increments it, so the
    // 8-attempt dead-letter threshold reflects real delivery attempts.
    const attempts = Number(event?.attempts || 0) + 1;
    const dead = attempts >= 8;
    const backoffMs = Math.min(60 * 60 * 1000, 2 ** Math.min(10, attempts) * 1000);
    await this.events.updateOne(
      { eventId },
      {
        $set: {
          status: dead ? 'dead' : 'failed',
          error: String(error).slice(0, 1000),
          availableAt: new Date(Date.now() + backoffMs),
          lockedAt: undefined,
          deadLetteredAt: dead ? new Date() : undefined,
          ...(deliveryResults?.length ? { deliveryResults: deliveryResults.slice(-20) } : {}),
        },
        $inc: { attempts: 1 },
      },
    );
  }

  private async claimNext() {
    const now = new Date();
    const event: any = await this.events.findOneAndUpdate(
      {
        status: { $in: ['pending', 'failed'] },
        availableAt: { $lte: now },
        $or: [
          { lockedAt: { $exists: false } },
          { lockedAt: null },
          { lockedAt: { $lt: new Date(now.getTime() - 120_000) } },
        ],
      },
      // No attempts increment here: attempts is the failure counter used by
      // markFailed for backoff and the dead-letter threshold.
      { $set: { lockedAt: new Date() } },
      { new: true, sort: { createdAt: 1 } },
    );
    return event;
  }

  private async deliver(event: any): Promise<{ ok: boolean; results: any[]; error?: string }> {
    const hooks: any[] = await this.webhooks.find({
      companyId: event.companyId,
      active: true,
      $or: [{ events: '*' }, { events: event.type }],
    }).lean();
    if (hooks.length === 0) return { ok: true, results: [] };
    const body = JSON.stringify({
      id: event.eventId,
      type: event.type,
      companyId: event.companyId,
      at: event.createdAt || new Date().toISOString(),
      payload: event.payload || {},
    });
    const results: any[] = [];
    for (const hook of hooks) {
      const signature = crypto.createHmac('sha256', hook.secret).update(body).digest('hex');
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const res = await fetch(hook.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-wheelhouse-event': String(event.type),
            'x-wheelhouse-signature': signature,
          },
          body,
          signal: controller.signal,
        });
        clearTimeout(timer);
        results.push({ webhookId: String(hook._id), ok: res.ok, status: res.status });
        await this.webhooks.updateOne(
          { _id: hook._id },
          {
            $set: {
              lastStatus: res.ok ? 'delivered' : `failed_${res.status}`,
              lastDeliveredAt: new Date(),
              lastError: res.ok ? undefined : `HTTP ${res.status}`,
            },
          },
        );
      } catch (err: any) {
        const message = err?.name === 'AbortError' ? 'timeout' : String(err?.message || 'delivery failed');
        results.push({ webhookId: String(hook._id), ok: false, error: message });
        await this.webhooks.updateOne(
          { _id: hook._id },
          { $set: { lastStatus: 'failed', lastError: message } },
        ).catch(() => null);
      }
    }
    const failed = results.filter((r) => !r.ok);
    return {
      ok: failed.length === 0,
      results,
      error: failed.length ? failed.map((r) => r.error || `HTTP ${r.status}`).join('; ') : undefined,
    };
  }

  async processBatch(limit = 25) {
    let processed = 0;
    let published = 0;
    let failed = 0;
    for (let i = 0; i < limit; i += 1) {
      const event = await this.claimNext();
      if (!event) break;
      processed += 1;
      const result = await this.deliver(event);
      if (result.ok) {
        await this.events.updateOne(
          { _id: event._id },
          {
            $set: {
              status: 'published',
              publishedAt: new Date(),
              lockedAt: undefined,
              deliveryResults: result.results.slice(-20),
            },
          },
        );
        published += 1;
      } else {
        await this.markFailed(event.eventId, result.error || 'webhook delivery failed', result.results);
        failed += 1;
      }
    }
    return { processed, published, failed };
  }

  async replay(id: string, companyId: string) {
    const event: any = await this.events.findOneAndUpdate(
      { _id: id, companyId },
      { $set: { status: 'pending', availableAt: new Date(), lockedAt: undefined, deadLetteredAt: undefined, error: undefined, attempts: 0 } },
      { new: true },
    );
    if (!event) throw new NotFoundException('Outbox event not found');
    return event;
  }

  list(companyId: string, limit = 100, status?: string) {
    const filter: any = { companyId };
    if (status) filter.status = String(status);
    return this.events.find(filter).sort({ createdAt: -1 }).limit(Math.min(limit, 500)).lean();
  }

  async stats(companyId: string) {
    const rows = await this.events.aggregate([
      { $match: { companyId } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    const counts = rows.reduce((acc: Record<string, number>, row: any) => {
      acc[String(row._id)] = Number(row.count || 0);
      return acc;
    }, {});
    const oldestDead = await this.events.findOne({ companyId, status: 'dead' }).sort({ createdAt: 1 }).lean();
    return {
      counts,
      pending: counts.pending || 0,
      failed: counts.failed || 0,
      dead: counts.dead || 0,
      published: counts.published || 0,
      oldestDeadAt: (oldestDead as any)?.createdAt || null,
    };
  }

  async replayAllDead(companyId: string, limit = 50) {
    const rows = await this.events.find({ companyId, status: 'dead' }).sort({ createdAt: 1 }).limit(Math.min(limit, 200)).lean();
    let replayed = 0;
    for (const row of rows) {
      await this.events.updateOne(
        { _id: row._id, companyId, status: 'dead' },
        {
          $set: {
            status: 'pending',
            availableAt: new Date(),
            lockedAt: undefined,
            deadLetteredAt: undefined,
            error: undefined,
            attempts: 0,
          },
        },
      );
      replayed += 1;
    }
    return { success: true, replayed };
  }

  deliveriesForWebhook(companyId: string, webhookId: string) {
    return this.events.find({
      companyId,
      'deliveryResults.webhookId': String(webhookId),
    }).select('eventId type status attempts createdAt deliveryResults').sort({ createdAt: -1 }).limit(100).lean();
  }
}
