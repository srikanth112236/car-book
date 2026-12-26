import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model, type ClientSession } from 'mongoose';
import {
  MilestoneOutbox,
  type MilestoneOutboxDocument,
} from './schemas/milestone-outbox.schema';

export const MILESTONE_OUTBOX_EVENTS = {
  tripCompleted: 'trip.completed',
  ratingSubmitted: 'rating.submitted',
  tripReversed: 'trip.reversed',
} as const;

export interface AppendMilestoneEventInput {
  eventId?: string;
  companyId: string;
  type: string;
  payload: Record<string, any>;
  now?: Date;
  session?: ClientSession;
}

export interface AppendMilestoneEventResult {
  event: any;
  duplicate: boolean;
  created: boolean;
}

function newEventId(): string {
  return `mev_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

/**
 * Durable append-only outbox for milestone engine events (Phase 3).
 *
 * Ride completion, delivery completion, customer ratings and refund/reversal
 * paths append deterministic eventIds in the same DB session when available.
 * The worker claims pending/failed events and retries with backoff; duplicate
 * appends are idempotent and never create a second row.
 */
@Injectable()
export class MilestoneOutboxService {
  constructor(
    @InjectModel(MilestoneOutbox.name)
    private readonly outbox: Model<MilestoneOutboxDocument>,
  ) {}

  async appendEvent(input: AppendMilestoneEventInput): Promise<AppendMilestoneEventResult> {
    const companyId = String(input?.companyId ?? '').trim();
    if (!companyId) throw new BadRequestException('companyId is required');
    const type = String(input?.type ?? '').trim();
    if (!type) throw new BadRequestException('event type is required');
    const eventId =
      input?.eventId !== undefined && String(input.eventId).trim()
        ? String(input.eventId).trim()
        : newEventId();
    const now = input?.now instanceof Date && Number.isFinite(input.now.getTime())
      ? input.now
      : new Date();

    let existingQuery: any = this.outbox.findOne({ eventId });
    if (input?.session && typeof existingQuery.session === 'function') {
      existingQuery = existingQuery.session(input.session);
    }
    if (existingQuery && typeof existingQuery.lean === 'function') {
      existingQuery = existingQuery.lean();
    }
    const existing = plain(await existingQuery);
    if (existing) {
      return { event: existing, duplicate: true, created: false };
    }

    const doc: Record<string, any> = {
      eventId,
      companyId,
      type,
      payload: input?.payload && typeof input.payload === 'object' ? { ...input.payload } : {},
      status: 'pending',
      attempts: 0,
      nextAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    };
    try {
      const created: any = input?.session
        ? await this.outbox.create(doc as any, { session: input.session } as any)
        : await this.outbox.create(doc as any);
      return { event: plain(created), duplicate: false, created: true };
    } catch (error) {
      if (isDuplicateKey(error)) {
        const raced: any = await this.outbox.findOne({ eventId }).lean();
        if (raced) return { event: plain(raced), duplicate: true, created: false };
      }
      throw error;
    }
  }
}
