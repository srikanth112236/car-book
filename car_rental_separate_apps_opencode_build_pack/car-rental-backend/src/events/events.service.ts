import { Injectable, Logger, Optional, Inject, forwardRef } from '@nestjs/common';
import { EventEmitter } from 'events';
import { RealtimeGateway } from '../notifications/realtime.gateway';
import { OutboxService } from '../common/outbox/outbox.service';
import { RealtimeMetricsService } from '../common/metrics/realtime-metrics.service';

export interface DomainEvent {
  /** Unique id for idempotent handling */
  id: string;
  type: string;
  companyId: string;
  at: string;
  payload: Record<string, any>;
}

export const DOMAIN_EVENTS = [
  'lead.created', 'lead.assigned', 'followup.due',
  'quote.sent', 'quote.accepted',
  'booking.created', 'booking.confirmed', 'booking.cancelled',
  'payment.received', 'driver.assigned', 'driver.accepted',
  'driver.arrived', 'ride.started', 'ride.completed',
  'invoice.created', 'reward.earned', 'referral.rewarded',
  'review.requested', 'document.expiring', 'ticket.created',
  'ticket.comment_added', 'ticket.status_changed', 'tenant.created',
  'partner.commission', 'subscription.renewed', 'billing.trial_expiring_soon',
];

/**
 * In-process domain event bus with idempotency guard.
 * Automatically broadcasts domain events over WebSockets to all 5 roles.
 */
@Injectable()
export class EventsService {
  private readonly emitter = new EventEmitter();
  private readonly seen = new Map<string, number>();
  private readonly logger = new Logger(EventsService.name);

  constructor(
    @Optional() @Inject(forwardRef(() => RealtimeGateway)) private readonly realtimeGateway?: RealtimeGateway,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly realtimeMetrics?: RealtimeMetricsService,
  ) {
    this.emitter.setMaxListeners(50);
  }

  publish(type: string, companyId: string, payload: Record<string, any> = {}, id?: string) {
    const event: DomainEvent = {
      id: id ?? `${type}:${Date.now()}:${Math.random().toString(36).slice(2)}`,
      type, companyId, at: new Date().toISOString(), payload,
    };
    if (this.seen.has(event.id)) return event; // idempotent
    this.seen.set(event.id, Date.now());
    if (this.seen.size > 5000) {
      const first = this.seen.keys().next().value;
      if (first) this.seen.delete(first);
    }
    this.logger.debug(`event ${event.type} ${event.id}`);
    this.realtimeMetrics?.recordEmit();
    // Persistent outbox for replay/reconciliation. Delivery remains in-process
    // today; workers can consume pending rows without changing publishers.
    void this.outbox?.enqueue(event);
    this.emitter.emit(event.type, event);
    this.emitter.emit('*', event);

    // Multi-Role Realtime WebSocket Broadcast
    if (this.realtimeGateway) {
      try {
        if (companyId) {
          this.realtimeGateway.emitToCompany(companyId, event.type, event);
        }
        if (payload.branchId) {
          this.realtimeGateway.emitToBranch(String(payload.branchId), event.type, event);
        }
        // Broadcast to SuperAdmin
        this.realtimeGateway.emitToSuperadmin(event.type, event);
        // Broadcast to Support
        if (type.startsWith('ticket') || type.startsWith('system')) {
          this.realtimeGateway.emitToSupport(event.type, event);
        }
        // Broadcast to Driver if driverId is present in payload
        if (payload.driverId) {
          this.realtimeGateway.emitToDriver(String(payload.driverId), event.type, event);
        }
        if (payload.driverUserId) {
          this.realtimeGateway.emitToUser(String(payload.driverUserId), event.type, event);
        }
        // Broadcast to Customer by stable id, with a phone-room fallback for
        // legacy events that only carry a phone number.
        if (payload.customerId) {
          this.realtimeGateway.emitToCustomerId(String(payload.customerId), event.type, event);
        }
        if (payload.customerPhone || payload.phone) {
          this.realtimeGateway.emitToCustomer(payload.customerPhone || payload.phone, event.type, event);
        }
        // Broadcast to Partner if partnerId is present in payload
        if (payload.partnerId) {
          this.realtimeGateway.emitToPartner(payload.partnerId, event.type, event);
        }
      } catch {
        /* ignore WS broadcast errors */
      }
    }

    return event;
  }

  subscribe(type: string, handler: (e: DomainEvent) => void | Promise<void>) {
    const wrapped = async (e: DomainEvent) => {
      try {
        await handler(e);
      } catch (err: any) {
        this.logger.warn(`handler failed for ${type}: ${err.message}`);
      }
    };
    this.emitter.on(type, wrapped);
    return () => this.emitter.off(type, wrapped);
  }
}

