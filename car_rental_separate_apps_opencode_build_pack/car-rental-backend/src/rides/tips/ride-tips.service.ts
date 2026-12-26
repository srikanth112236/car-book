import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import {
  RideTip,
  type RideTipDocument,
  type RideTipPaymentMode,
} from './schemas/ride-tip.schema';

export const MIN_TIP_PAISE = 1000; // ₹10
export const MAX_TIP_PAISE = 50000; // ₹500
const VALID_MODES = new Set<RideTipPaymentMode>(['upi', 'card', 'cash', 'wallet']);

@Injectable()
export class RideTipsService {
  constructor(
    @InjectModel(RideTip.name)
    private readonly tips: Model<RideTipDocument>,
  ) {}

  private assertCustomer(principal: PushDevicePrincipal) {
    if (!principal?.companyId || !principal?.principalId) {
      throw new ForbiddenException({ code: 'AUTH_REQUIRED', message: 'Sign in required.' });
    }
    if (principal.principalType !== 'customer') {
      throw new ForbiddenException({
        code: 'CUSTOMER_ONLY',
        message: 'Only customers can send captain tips.',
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
        message: 'Only captains can view tip summaries.',
      });
    }
  }

  async submitTip(
    principal: PushDevicePrincipal,
    rideId: string,
    input: {
      riderId?: string;
      amountPaise?: number;
      paymentMode?: RideTipPaymentMode;
      idempotencyKey?: string;
      note?: string;
    },
  ) {
    this.assertCustomer(principal);
    const cleanRideId = String(rideId ?? '').trim();
    const cleanRiderId = String(input?.riderId ?? '').trim();
    const amountPaise = Math.round(Number(input?.amountPaise ?? 0));
    const paymentMode = (String(input?.paymentMode ?? 'upi').toLowerCase() as RideTipPaymentMode);
    const idempotencyKey =
      String(input?.idempotencyKey ?? '').trim() ||
      `tip:${principal.principalId}:${cleanRideId}`;

    if (!cleanRideId || !cleanRiderId) {
      throw new BadRequestException({
        code: 'TIP_RIDE_REQUIRED',
        message: 'Ride ID and Captain ID are required.',
      });
    }
    if (!Number.isFinite(amountPaise) || amountPaise < MIN_TIP_PAISE || amountPaise > MAX_TIP_PAISE) {
      throw new BadRequestException({
        code: 'TIP_AMOUNT_INVALID',
        message: 'Tip must be between ₹10 and ₹500.',
      });
    }
    if (!VALID_MODES.has(paymentMode)) {
      throw new BadRequestException({
        code: 'TIP_MODE_INVALID',
        message: 'Unsupported tip payment mode.',
      });
    }

    // Idempotent check first so retries never duplicate a tip.
    const existing = await this.tips
      .findOne({
        companyId: principal.companyId,
        $or: [
          { idempotencyKey },
          { rideId: cleanRideId, customerId: principal.principalId },
        ],
      })
      .lean();

    if (existing) {
      return {
        tip: {
          rideId: existing.rideId,
          riderId: existing.riderId,
          amountPaise: existing.amountPaise,
          paymentMode: existing.paymentMode,
          status: existing.status,
          platformFeePaise: 0,
        },
        duplicate: true,
      };
    }

    const doc = await this.tips.create({
      companyId: principal.companyId,
      rideId: cleanRideId,
      customerId: principal.principalId,
      riderId: cleanRiderId,
      amountPaise,
      paymentMode,
      status: paymentMode === 'cash' ? 'pending' : 'paid',
      idempotencyKey,
      note: String(input?.note ?? '').trim().slice(0, 140),
    });

    return {
      tip: {
        rideId: doc.rideId,
        riderId: doc.riderId,
        amountPaise: doc.amountPaise,
        paymentMode: doc.paymentMode,
        status: doc.status,
        platformFeePaise: 0, // 100% of every tip goes to the Captain.
      },
      duplicate: false,
    };
  }

  async getTipForRide(principal: PushDevicePrincipal, rideId: string) {
    if (!principal?.companyId || !principal?.principalId) {
      throw new ForbiddenException({ code: 'AUTH_REQUIRED', message: 'Sign in required.' });
    }
    const cleanRideId = String(rideId ?? '').trim();
    const row = await this.tips
      .findOne({
        companyId: principal.companyId,
        rideId: cleanRideId,
        ...(principal.principalType === 'customer'
          ? { customerId: principal.principalId }
          : { riderId: principal.principalId }),
      })
      .lean();

    if (!row) return { tip: null };
    return {
      tip: {
        rideId: row.rideId,
        riderId: row.riderId,
        amountPaise: row.amountPaise,
        paymentMode: row.paymentMode,
        status: row.status,
        platformFeePaise: 0,
      },
    };
  }

  async getCaptainTipSummary(principal: PushDevicePrincipal) {
    this.assertCaptain(principal);
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const rows = await this.tips
      .find({
        companyId: principal.companyId,
        riderId: principal.principalId,
        status: { $in: ['paid', 'pending'] },
      })
      .select({ amountPaise: 1, createdAt: 1 })
      .lean();

    let totalTipsPaise = 0;
    let todayTipsPaise = 0;
    for (const row of rows as any[]) {
      const amt = Number(row.amountPaise ?? 0);
      totalTipsPaise += amt;
      if (row.createdAt && new Date(row.createdAt) >= startOfDay) {
        todayTipsPaise += amt;
      }
    }

    return {
      totalTipsPaise,
      todayTipsPaise,
      tipCount: rows.length,
    };
  }
}
