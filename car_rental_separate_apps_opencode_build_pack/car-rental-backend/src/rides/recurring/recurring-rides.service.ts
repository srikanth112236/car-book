import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import {
  RecurringRide,
  type RecurringRideDocument,
  type RecurringRideStatus,
} from './schemas/recurring-ride.schema';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_ACTIVE_PLANS = 10;

@Injectable()
export class RecurringRidesService {
  constructor(
    @InjectModel(RecurringRide.name)
    private readonly plans: Model<RecurringRideDocument>,
  ) {}

  private assertCustomer(principal: PushDevicePrincipal) {
    if (!principal?.companyId || !principal?.principalId) {
      throw new ForbiddenException({ code: 'AUTH_REQUIRED', message: 'Sign in required.' });
    }
    if (principal.principalType !== 'customer') {
      throw new ForbiddenException({
        code: 'CUSTOMER_ONLY',
        message: 'Only customer accounts can manage recurring rides.',
      });
    }
  }

  private assertCaptain(principal: PushDevicePrincipal) {
    if (!principal?.companyId || !principal?.principalId) {
      throw new ForbiddenException({ code: 'AUTH_REQUIRED', message: 'Sign in required.' });
    }
    if (principal.principalType !== 'captain') {
      throw new ForbiddenException({
        code: 'CAPTAIN_ONLY',
        message: 'Only captains can view assigned recurring rides.',
      });
    }
  }

  private sanitizeDays(days: unknown): number[] {
    if (!Array.isArray(days)) return [1, 2, 3, 4, 5];
    const clean = [...new Set(days.map((d) => Number(d)).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    if (clean.length === 0) {
      throw new BadRequestException({ code: 'DAYS_REQUIRED', message: 'Select at least one day.' });
    }
    return clean;
  }

  async createPlan(
    principal: PushDevicePrincipal,
    body: {
      pickup?: { address?: string; lat?: number; lng?: number };
      drop?: { address?: string; lat?: number; lng?: number };
      vehicleClass?: string;
      daysOfWeek?: number[];
      timeLocal?: string;
      timezone?: string;
      preferredRiderId?: string;
      paymentMode?: string;
    },
  ) {
    this.assertCustomer(principal);
    const pickupAddr = String(body?.pickup?.address ?? '').trim();
    const dropAddr = String(body?.drop?.address ?? '').trim();
    const timeLocal = String(body?.timeLocal ?? '').trim();

    if (!pickupAddr || !dropAddr) {
      throw new BadRequestException({ code: 'ROUTE_REQUIRED', message: 'Pickup and drop addresses are required.' });
    }
    if (!TIME_RE.test(timeLocal)) {
      throw new BadRequestException({ code: 'TIME_INVALID', message: 'Use 24-hour HH:mm format (e.g. 09:00).' });
    }

    const activeCount = await this.plans.countDocuments({
      companyId: principal.companyId,
      customerId: principal.principalId,
      status: { $in: ['active', 'paused'] },
    });
    if (activeCount >= MAX_ACTIVE_PLANS) {
      throw new BadRequestException({
        code: 'RECURRING_LIMIT',
        message: `You can have up to ${MAX_ACTIVE_PLANS} recurring rides.`,
      });
    }

    const doc = await this.plans.create({
      companyId: principal.companyId,
      customerId: principal.principalId,
      pickup: {
        address: pickupAddr.slice(0, 200),
        ...(typeof body?.pickup?.lat === 'number' ? { lat: body.pickup.lat } : {}),
        ...(typeof body?.pickup?.lng === 'number' ? { lng: body.pickup.lng } : {}),
      },
      drop: {
        address: dropAddr.slice(0, 200),
        ...(typeof body?.drop?.lat === 'number' ? { lat: body.drop.lat } : {}),
        ...(typeof body?.drop?.lng === 'number' ? { lng: body.drop.lng } : {}),
      },
      vehicleClass: String(body?.vehicleClass ?? 'CAB_MINI').trim().slice(0, 40),
      daysOfWeek: this.sanitizeDays(body?.daysOfWeek),
      timeLocal,
      timezone: String(body?.timezone ?? 'Asia/Kolkata').trim().slice(0, 60),
      preferredRiderId: String(body?.preferredRiderId ?? '').trim().slice(0, 80),
      paymentMode: String(body?.paymentMode ?? 'upi').trim().slice(0, 20),
      status: 'active',
    });

    return { plan: this.serialize(doc) };
  }

  async listCustomerPlans(principal: PushDevicePrincipal) {
    this.assertCustomer(principal);
    const rows = await this.plans
      .find({
        companyId: principal.companyId,
        customerId: principal.principalId,
        status: { $in: ['active', 'paused'] },
      })
      .sort({ createdAt: -1 })
      .limit(MAX_ACTIVE_PLANS)
      .lean();
    return { items: rows.map((row) => this.serialize(row)) };
  }

  async listCaptainUpcoming(principal: PushDevicePrincipal) {
    this.assertCaptain(principal);
    const rows = await this.plans
      .find({
        companyId: principal.companyId,
        preferredRiderId: principal.principalId,
        status: 'active',
      })
      .sort({ timeLocal: 1 })
      .limit(20)
      .lean();
    // Privacy: never leak customer phone or exact home coordinates before dispatch.
    return {
      items: rows.map((row: any) => ({
        id: String(row._id),
        pickupArea: String(row.pickup?.address ?? '').split(',')[0] || 'Nearby area',
        dropArea: String(row.drop?.address ?? '').split(',')[0] || 'Destination',
        vehicleClass: row.vehicleClass,
        daysOfWeek: row.daysOfWeek,
        timeLocal: row.timeLocal,
      })),
    };
  }

  async updatePlan(
    principal: PushDevicePrincipal,
    planId: string,
    body: {
      status?: RecurringRideStatus;
      timeLocal?: string;
      daysOfWeek?: number[];
      preferredRiderId?: string;
      skipDateLocal?: string;
    },
  ) {
    this.assertCustomer(principal);
    const update: Record<string, any> = {};
    if (body?.status && ['active', 'paused', 'cancelled'].includes(body.status)) {
      update.status = body.status;
    }
    if (body?.timeLocal !== undefined) {
      const t = String(body.timeLocal).trim();
      if (!TIME_RE.test(t)) {
        throw new BadRequestException({ code: 'TIME_INVALID', message: 'Use 24-hour HH:mm format.' });
      }
      update.timeLocal = t;
    }
    if (body?.daysOfWeek !== undefined) {
      update.daysOfWeek = this.sanitizeDays(body.daysOfWeek);
    }
    if (body?.preferredRiderId !== undefined) {
      update.preferredRiderId = String(body.preferredRiderId).trim().slice(0, 80);
    }
    if (body?.skipDateLocal !== undefined) {
      update.skipDateLocal = String(body.skipDateLocal).trim().slice(0, 10);
    }

    const updated = await this.plans
      .findOneAndUpdate(
        {
          _id: planId,
          companyId: principal.companyId,
          customerId: principal.principalId,
        },
        { $set: update },
        { new: true },
      )
      .lean();

    if (!updated) {
      throw new NotFoundException({ code: 'PLAN_NOT_FOUND', message: 'Recurring ride not found.' });
    }
    return { plan: this.serialize(updated) };
  }

  async cancelPlan(principal: PushDevicePrincipal, planId: string) {
    return this.updatePlan(principal, planId, { status: 'cancelled' });
  }

  private serialize(row: any) {
    return {
      id: String(row._id),
      pickup: row.pickup,
      drop: row.drop,
      vehicleClass: row.vehicleClass,
      daysOfWeek: row.daysOfWeek,
      timeLocal: row.timeLocal,
      timezone: row.timezone,
      preferredRiderId: row.preferredRiderId || null,
      paymentMode: row.paymentMode,
      status: row.status,
      skipDateLocal: row.skipDateLocal || null,
      lastRideId: row.lastRideId || null,
    };
  }
}
