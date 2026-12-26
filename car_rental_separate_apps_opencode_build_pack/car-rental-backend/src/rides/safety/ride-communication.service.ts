import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type {
  RideCallSessionRequestDto,
  RideChatMessageRequestDto,
} from '../contracts/ride.dto';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';
import { findOneAndUpdateLean, findOneLean } from '../rides/ride-store.utils';
import {
  RIDE_CALL_MAX_SESSIONS,
  RIDE_CHAT_MAX_MESSAGES,
  RIDE_COMMUNICATION_OPEN_STATUSES,
  RIDE_DEV_MASKED_CALL_DISCLOSURE,
  RIDE_LIVE_MASKED_CALL_DISCLOSURE,
  assertRideCallPurpose,
  isRideCommunicationOpen,
  listPublicRideChatMessages,
  normalizeRideChatMessageInput,
  resolveRideCallSessionTtlSec,
  toPublicRideCallSession,
  toPublicRideChatMessage,
  type RideCallPurpose,
} from './ride-communication.rules';
import {
  rideMaskedCallUnavailable,
  resolveRideMaskedCallProvider,
  type RideMaskedCallProvider,
} from './ride-masked-call.provider';

export interface RideCommunicationOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  maskedCallProvider?: RideMaskedCallProvider;
}

type RideChatActorRole = 'customer' | 'rider';

function cleanId(value: unknown, label: string, max = 160): string {
  const text = typeof value === 'string' ? value.trim() : String(value ?? '').trim();
  if (!text) throw new BadRequestException(`${label} is required`);
  if (text.length > max) throw new BadRequestException(`${label} is too long`);
  return text;
}

function normalizeNow(value: unknown): Date {
  if (value === undefined || value === null) return new Date();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new BadRequestException('now must be a valid Date');
  }
  return value;
}

/**
 * Local Rides masked chat + masked call sessions (Phase 6.5).
 *
 * Chat messages and call-session metadata are embedded in capped arrays on the
 * ride document (`chatMessages` <= 100, `callSessions` <= 20) so no new
 * collection/index is needed and writes are atomic via `$push` + `$slice`.
 * Access is scoped to the ride owner (customer JWT) or assigned rider (rider
 * JWT); raw phone numbers are never read, persisted, returned, audited or sent
 * to the masked-call provider.
 */
@Injectable()
export class RideCommunicationService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit is best-effort; communication result still returns */
    }
  }

  private customerScope(customer: RideCustomerPrincipal): { companyId: string; customerId: string } {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    return { companyId, customerId };
  }

  private riderScope(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String((rider as any)?.companyId || '').trim();
    const riderId = String((rider as any)?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  private async loadRideForCustomer(companyId: string, rideId: string, customerId: string): Promise<any> {
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride does not belong to this customer' });
    }
    return ride;
  }

  private async loadRideForRider(companyId: string, rideId: string, riderId: string): Promise<any> {
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    if (String(ride.assignment?.riderId || '').trim() !== riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride is not assigned to this driver' });
    }
    return ride;
  }

  private closedChatError(rideId: string, status: string): ConflictException {
    return new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_CHAT_CLOSED',
      message: `Masked chat is closed for ride status ${status}`,
      rideId,
      status,
    });
  }

  private closedCallError(rideId: string, status: string): ConflictException {
    return new ConflictException({
      code: 'RIDE_INVALID_TRANSITION',
      reasonCode: 'RIDE_CALL_CLOSED',
      message: `Masked call sessions are closed for ride status ${status}`,
      rideId,
      status,
    });
  }

  private chatFilter(
    role: RideChatActorRole,
    scope: { companyId: string; customerId?: string; riderId?: string },
    rideId: string,
  ): Record<string, any> {
    return {
      companyId: scope.companyId,
      rideId,
      ...(role === 'customer'
        ? { customerId: scope.customerId }
        : { 'assignment.riderId': scope.riderId }),
      status: { $in: [...RIDE_COMMUNICATION_OPEN_STATUSES] },
    };
  }

  private async sendMessageInternal(
    role: RideChatActorRole,
    scope: { companyId: string; customerId?: string; riderId?: string },
    rideIdInput: string,
    dto: RideChatMessageRequestDto | Record<string, any>,
    options: RideCommunicationOptions,
  ): Promise<Record<string, any>> {
    const rideId = cleanId(rideIdInput, 'rideId', 120);
    const normalized = normalizeRideChatMessageInput(dto as any);
    if (!normalized.ok) {
      throw new BadRequestException({
        code: normalized.error,
        message:
          normalized.error === 'CHAT_TEXT_REQUIRED'
            ? 'Message text is required'
            : normalized.error === 'CHAT_TEXT_TOO_LONG'
              ? 'Message text must be at most 1000 characters'
              : 'quickReply must be at most 80 characters',
      });
    }
    const ride =
      role === 'customer'
        ? await this.loadRideForCustomer(scope.companyId, rideId, scope.customerId!)
        : await this.loadRideForRider(scope.companyId, rideId, scope.riderId!);
    if (!isRideCommunicationOpen(ride.status)) {
      throw this.closedChatError(rideId, String(ride.status));
    }
    const now = normalizeNow(options.now);
    const text = String(normalized.text);
    const quickReply = normalized.quickReply ? String(normalized.quickReply) : undefined;
    const messageId = `rmsg_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const record = {
      messageId,
      rideId,
      companyId: scope.companyId,
      senderRole: role,
      senderId: role === 'customer' ? scope.customerId : scope.riderId,
      text,
      ...(quickReply ? { quickReply } : {}),
      createdAt: now,
    };
    const updated = await findOneAndUpdateLean(
      this.rides,
      this.chatFilter(role, scope, rideId),
      {
        $push: {
          chatMessages: { $each: [record], $slice: -RIDE_CHAT_MAX_MESSAGES },
        },
      },
      { new: true },
    );
    if (!updated) {
      throw this.closedChatError(rideId, String(ride.status));
    }
    const message = toPublicRideChatMessage(record);
    if (!message) {
      throw new BadRequestException({ code: 'CHAT_MESSAGE_INVALID', message: 'Message could not be saved' });
    }
    await this.writeAudit({
      companyId: scope.companyId,
      actorId: role === 'customer' ? scope.customerId : scope.riderId,
      action: 'rides.chat.message_sent',
      entity: 'rides.ride',
      entityId: rideId,
      after: {
        messageId,
        rideId,
        senderRole: role,
        textLength: text.length,
        quickReplyPresent: Boolean(quickReply),
      },
    });
    const recipientAudience = role === 'customer' ? 'captain' : 'customer';
    const recipientId =
      role === 'customer'
        ? String(ride.assignment?.riderId ?? '').trim()
        : String(ride.customerId ?? scope.customerId ?? '').trim();
    if (recipientId) {
      await dispatchNotificationBestEffort(this.notifications, {
        companyId: scope.companyId,
        audience: recipientAudience,
        principalId: recipientId,
        event: 'chat.message',
        data: { rideId, messageId },
        dedupeKey: `chat:${rideId}:${messageId}`,
        now,
        env: options.env,
      });
    }
    return message;
  }

  private async createCallSessionInternal(
    role: RideChatActorRole,
    scope: { companyId: string; customerId?: string; riderId?: string },
    rideIdInput: string,
    dto: RideCallSessionRequestDto | Record<string, any>,
    options: RideCommunicationOptions,
  ): Promise<Record<string, any>> {
    const rideId = cleanId(rideIdInput, 'rideId', 120);
    const purpose: RideCallPurpose = assertRideCallPurpose((dto as any)?.purpose);
    const ride =
      role === 'customer'
        ? await this.loadRideForCustomer(scope.companyId, rideId, scope.customerId!)
        : await this.loadRideForRider(scope.companyId, rideId, scope.riderId!);
    if (!isRideCommunicationOpen(ride.status)) {
      throw this.closedCallError(rideId, String(ride.status));
    }
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const ttlSec = resolveRideCallSessionTtlSec(env);
    const expiresAt = new Date(now.getTime() + ttlSec * 1000);
    const callSessionId = `rcall_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const provider = options.maskedCallProvider ?? resolveRideMaskedCallProvider(env);
    const relay = await provider.createSession({
      companyId: scope.companyId,
      rideId,
      ...(ride.assignment?.riderId ? { riderId: String(ride.assignment.riderId) } : {}),
      actorRole: role,
      purpose,
      ttlSec,
      now,
      callSessionId,
    });
    const maskedNumber = String(relay?.maskedNumber ?? '').trim();
    const providerName = String(relay?.provider ?? '').trim();
    if (!maskedNumber || !providerName) {
      throw rideMaskedCallUnavailable('INVALID_PROVIDER_RESPONSE', {
        provider: provider.name,
        selected: provider.selection,
      });
    }
    const devMode = relay.devMode === true || provider.devMode === true;
    const live = relay.devMode === true ? false : provider.live === true;
    const disclosure = devMode ? RIDE_DEV_MASKED_CALL_DISCLOSURE : RIDE_LIVE_MASKED_CALL_DISCLOSURE;
    const record = {
      callSessionId,
      rideId,
      companyId: scope.companyId,
      actorRole: role,
      actorId: role === 'customer' ? scope.customerId : scope.riderId,
      ...(ride.assignment?.riderId ? { riderId: String(ride.assignment.riderId) } : {}),
      purpose,
      maskedNumber,
      provider: providerName,
      devMode,
      live,
      disclosure,
      createdAt: now,
      expiresAt,
    };
    const updated = await findOneAndUpdateLean(
      this.rides,
      this.chatFilter(role, scope, rideId),
      {
        $push: {
          callSessions: { $each: [record], $slice: -RIDE_CALL_MAX_SESSIONS },
        },
      },
      { new: true },
    );
    if (!updated) {
      throw this.closedCallError(rideId, String(ride.status));
    }
    const session = toPublicRideCallSession(record);
    if (!session) {
      throw new BadRequestException({ code: 'CALL_SESSION_INVALID', message: 'Call session could not be saved' });
    }
    await this.writeAudit({
      companyId: scope.companyId,
      actorId: role === 'customer' ? scope.customerId : scope.riderId,
      action: 'rides.call_session.created',
      entity: 'rides.ride',
      entityId: rideId,
      after: {
        callSessionId,
        rideId,
        actorRole: role,
        purpose,
        provider: providerName,
        devMode,
        live,
        expiresAt: expiresAt.toISOString(),
      },
    });
    return session;
  }

  async getCustomerThread(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
  ): Promise<Record<string, any>> {
    const scope = this.customerScope(customer);
    const rideId = cleanId(rideIdInput, 'rideId', 120);
    const ride = await this.loadRideForCustomer(scope.companyId, rideId, scope.customerId);
    return { messages: listPublicRideChatMessages(ride.chatMessages) };
  }

  async sendCustomerMessage(
    customer: RideCustomerPrincipal,
    rideId: string,
    dto: RideChatMessageRequestDto | Record<string, any>,
    options: RideCommunicationOptions = {},
  ): Promise<Record<string, any>> {
    return this.sendMessageInternal('customer', this.customerScope(customer), rideId, dto, options);
  }

  async createCustomerCallSession(
    customer: RideCustomerPrincipal,
    rideId: string,
    dto: RideCallSessionRequestDto | Record<string, any>,
    options: RideCommunicationOptions = {},
  ): Promise<Record<string, any>> {
    return this.createCallSessionInternal('customer', this.customerScope(customer), rideId, dto, options);
  }

  async getRiderThread(
    rider: RideRiderPrincipal,
    rideIdInput: string,
  ): Promise<Record<string, any>> {
    const scope = this.riderScope(rider);
    const rideId = cleanId(rideIdInput, 'rideId', 120);
    const ride = await this.loadRideForRider(scope.companyId, rideId, scope.riderId);
    return { messages: listPublicRideChatMessages(ride.chatMessages) };
  }

  async sendRiderMessage(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: RideChatMessageRequestDto | Record<string, any>,
    options: RideCommunicationOptions = {},
  ): Promise<Record<string, any>> {
    return this.sendMessageInternal('rider', this.riderScope(rider), rideId, dto, options);
  }

  async createRiderCallSession(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: RideCallSessionRequestDto | Record<string, any>,
    options: RideCommunicationOptions = {},
  ): Promise<Record<string, any>> {
    return this.createCallSessionInternal('rider', this.riderScope(rider), rideId, dto, options);
  }
}
