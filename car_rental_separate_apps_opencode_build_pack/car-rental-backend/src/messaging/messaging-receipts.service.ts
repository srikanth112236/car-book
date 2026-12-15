import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { AppNotification, NotificationDocument } from '../notifications/schemas/notification.schema';

interface ParsedReceipt {
  notificationId?: string;
  reference?: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  reason?: string;
  eventId?: string;
  rawStatus?: string;
}

const STATUS_RANK: Record<string, number> = {
  pending: 0,
  sent: 1,
  failed: 1,
  delivered: 2,
  read: 3,
};

@Injectable()
export class MessagingReceiptsService {
  private readonly logger = new Logger(MessagingReceiptsService.name);

  constructor(
    @InjectModel(AppNotification.name)
    private readonly notifications: Model<NotificationDocument>,
  ) {}

  private mapStatus(value: unknown): ParsedReceipt['status'] | null {
    const s = String(value || '').toLowerCase();
    if (['queued', 'accepted', 'sending', 'sent', 'submitted'].includes(s)) return 'sent';
    if (['delivered', 'delivery', 'email.delivered'].includes(s)) return 'delivered';
    if (['read', 'opened', 'email.opened'].includes(s)) return 'read';
    if (
      ['failed', 'undelivered', 'bounced', 'complained', 'rejected', 'email.bounced'].includes(s)
    ) {
      return 'failed';
    }
    return null;
  }

  parse(channel: string, body: any): ParsedReceipt[] {
    if (!body || typeof body !== 'object') return [];
    const out: ParsedReceipt[] = [];

    // Generic gateway payload (works for the built-in webhook adapters).
    if (body.status || body.reference || body.notificationId) {
      const status = this.mapStatus(body.status || body.event);
      if (status) {
        out.push({
          notificationId: body.notificationId ? String(body.notificationId) : undefined,
          reference: body.reference || body.providerReference || body.messageId,
          status,
          reason: body.reason || body.error,
          eventId: body.eventId ? String(body.eventId) : undefined,
          rawStatus: body.status,
        });
      }
    }

    // Twilio status callback (form or JSON).
    if (body.MessageSid) {
      const status = this.mapStatus(body.MessageStatus);
      if (status) {
        out.push({
          reference: String(body.MessageSid),
          status,
          reason: body.ErrorMessage,
          eventId: `twilio:${body.MessageSid}:${body.MessageStatus}`,
          rawStatus: body.MessageStatus,
        });
      }
    }

    // Meta WhatsApp statuses.
    if (String(body.object || '').includes('whatsapp') && Array.isArray(body.entry)) {
      for (const entry of body.entry) {
        for (const change of entry?.changes || []) {
          for (const statusRow of change?.value?.statuses || []) {
            const status = this.mapStatus(statusRow.status);
            if (!status) continue;
            out.push({
              reference: statusRow.id ? String(statusRow.id) : undefined,
              status,
              reason: statusRow.errors?.[0]?.title || statusRow.errors?.[0]?.message,
              eventId: `meta:${statusRow.id}:${statusRow.status}:${statusRow.timestamp || ''}`,
              rawStatus: statusRow.status,
            });
          }
        }
      }
    }

    // Resend events.
    if (String(body.type || '').startsWith('email.') && body.data?.email_id) {
      const status = this.mapStatus(body.type);
      if (status) {
        out.push({
          reference: String(body.data.email_id),
          status,
          reason: body.data?.bounce?.message || body.data?.error,
          eventId: body.data?.email_id ? `resend:${body.data.email_id}:${body.type}` : undefined,
          rawStatus: body.type,
        });
      }
    }

    return out;
  }

  async apply(companyId: string, channel: string, receipts: ParsedReceipt[]): Promise<number> {
    let updated = 0;
    for (const receipt of receipts) {
      const filter: any = { companyId };
      if (receipt.notificationId && isValidObjectId(receipt.notificationId)) {
        filter._id = receipt.notificationId;
      } else if (receipt.reference) {
        filter.providerReference = String(receipt.reference);
      } else {
        continue;
      }
      const n: any = await this.notifications.findOne(filter);
      if (!n) continue;
      if (receipt.eventId && (n.receipts || []).some((row: any) => row.eventId === receipt.eventId)) {
        continue;
      }
      const now = new Date();
      const currentRank = STATUS_RANK[String(n.status)] ?? 0;
      if (receipt.status === 'failed') {
        if (!['delivered', 'read'].includes(String(n.status))) {
          n.status = 'failed';
          n.failedAt = now;
        }
        n.lastError = String(receipt.reason || receipt.rawStatus || 'provider reported failure').slice(0, 500);
      } else {
        const nextRank = STATUS_RANK[receipt.status];
        if (nextRank > currentRank || n.status === 'failed') n.status = receipt.status;
        if (receipt.status === 'delivered') n.deliveredAt = n.deliveredAt || now;
        if (receipt.status === 'read') {
          n.deliveredAt = n.deliveredAt || now;
          n.readAt = n.readAt || now;
        }
        n.lastError = undefined;
      }
      const history = Array.isArray(n.receipts) ? n.receipts : [];
      history.push({
        channel,
        status: receipt.status,
        rawStatus: receipt.rawStatus,
        reason: receipt.reason ? String(receipt.reason).slice(0, 500) : undefined,
        eventId: receipt.eventId,
        at: now,
      });
      n.receipts = history.slice(-20);
      await n.save();
      updated += 1;
    }
    if (updated) {
      this.logger.log(`Applied ${updated} ${channel} delivery receipt(s) for ${companyId}`);
    }
    return updated;
  }
}
