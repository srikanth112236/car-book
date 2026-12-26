import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { DeliveryBookRequestDto, DeliveryCustomerBookingDto, DeliveryCustomerBookingListDto } from '../contracts/delivery.dto';
import type { PageQueryDto } from '../contracts/common.dto';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { DeliveryTrackingTokenService } from '../tracking/delivery-tracking-token.service';
import { DeliveryBookingService } from './delivery-booking.service';

export interface DeliveryCustomerPrincipal {
  userId: string;
  customerId: string;
  companyId: string;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function safeAddress(raw: any): Record<string, any> {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out: Record<string, any> = {};
  for (const key of ['pincode', 'locality', 'city', 'state']) {
    const value = src[key];
    if (value !== undefined && value !== null && String(value).trim()) out[key] = String(value);
  }
  return out;
}

/**
 * Authenticated customer delivery bookings: create, list own bookings and
 * read one own booking. Ownership is always scoped to the customer JWT's
 * tenant + linked CRM customer/user so another account or tenant gets 404.
 */
@Injectable()
export class DeliveryCustomerService {
  constructor(
    private readonly bookings: DeliveryBookingService,
    @InjectModel(DeliveryJob.name) private readonly jobs: Model<DeliveryJobDocument>,
    private readonly tracking: DeliveryTrackingTokenService,
  ) {}

  book(
    principal: DeliveryCustomerPrincipal,
    dto: DeliveryBookRequestDto,
    idempotencyKey: string | undefined,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    return this.bookings.book(dto, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      companyId: principal.companyId,
      actorId: principal.customerId,
      actorUserId: principal.userId,
      ...(options.now ? { now: options.now } : {}),
      ...(options.env ? { env: options.env } : {}),
    });
  }

  private ownershipFilter(principal: DeliveryCustomerPrincipal): Record<string, any> {
    return {
      companyId: principal.companyId,
      $or: [{ customerUserId: principal.userId }, { customerId: principal.customerId }],
    };
  }

  private toBookingDto(
    job: any,
    options: { includeTimeline?: boolean; now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): DeliveryCustomerBookingDto {
    const now = options.now instanceof Date ? options.now : new Date();
    const env = options.env ?? process.env;
    const out: DeliveryCustomerBookingDto = {
      jobId: String(job?.jobId ?? ''),
      jobNumber: String(job?.jobNumber ?? ''),
      status: String(job?.status ?? 'booked'),
      vehicleClass: String(job?.vehicleClass ?? ''),
      total: Number(job?.pricingSnapshot?.total ?? job?.payment?.amount ?? 0),
      paymentStatus: String(job?.payment?.status ?? 'pending'),
      createdAt: iso(job?.createdAt) ?? new Date(0).toISOString(),
      pickup: safeAddress(job?.pickup),
      drop: safeAddress(job?.drop),
    };
    const stored = job?.tracking ?? {};
    if (stored.issuedAt && stored.expiresAt && stored.tokenHash && !stored.revokedAt) {
      const expiresMs = new Date(stored.expiresAt).getTime();
      if (Number.isFinite(expiresMs) && expiresMs > now.getTime()) {
        try {
          const reissued = this.tracking.reissueFromStored({
            jobId: out.jobId,
            companyId: String(job.companyId),
            issuedAt: stored.issuedAt,
            expiresAt: stored.expiresAt,
            env,
          });
          if (reissued.tokenHash === String(stored.tokenHash)) {
            out.trackingToken = reissued.token;
            out.trackingUrl = reissued.trackingUrl;
          }
        } catch {
          /* omit non-reissuable tracking link */
        }
      }
    }
    if (options.includeTimeline) {
      const timeline = Array.isArray(job?.timeline) ? job.timeline : [];
      out.timeline = timeline.slice(-30).map((entry: any) => ({
        status: String(entry?.status ?? ''),
        at: iso(entry?.at) ?? new Date(0).toISOString(),
        ...(entry?.note ? { note: String(entry.note) } : {}),
      }));
    }
    return out;
  }

  async list(
    principal: DeliveryCustomerPrincipal,
    query: PageQueryDto = {},
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<DeliveryCustomerBookingListDto> {
    const page = Math.max(1, Math.floor(Number(query?.page ?? 1) || 1));
    const limit = Math.min(100, Math.max(1, Math.floor(Number(query?.limit ?? 20) || 20)));
    const filter = this.ownershipFilter(principal);
    const [rows, total] = await Promise.all([
      this.jobs
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      this.jobs.countDocuments(filter),
    ]);
    const items = (Array.isArray(rows) ? rows : []).map((job: any) =>
      this.toBookingDto(job, { now: options.now, env: options.env }),
    );
    return { items, page, limit, total: Number(total) || 0 };
  }

  async detail(
    principal: DeliveryCustomerPrincipal,
    reference: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<DeliveryCustomerBookingDto> {
    const ref = String(reference ?? '').trim();
    if (!ref || ref.length > 80) {
      throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'Delivery booking not found' });
    }
    const job: any = await this.jobs
      .findOne({
        companyId: principal.companyId,
        $and: [
          { $or: [{ customerUserId: principal.userId }, { customerId: principal.customerId }] },
          { $or: [{ jobId: ref }, { jobNumber: ref }] },
        ],
      })
      .lean();
    if (!job) {
      throw new NotFoundException({ code: 'BOOKING_NOT_FOUND', message: 'Delivery booking not found' });
    }
    return this.toBookingDto(job, {
      includeTimeline: true,
      now: options.now,
      env: options.env,
    });
  }
}
