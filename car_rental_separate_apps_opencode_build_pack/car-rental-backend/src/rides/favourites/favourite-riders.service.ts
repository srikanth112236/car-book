import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import { FavouriteRider, FavouriteRiderDocument } from './schemas/favourite-rider.schema';

export const MAX_FAVOURITES_PER_CUSTOMER = 10;

@Injectable()
export class FavouriteRidersService {
  constructor(
    @InjectModel(FavouriteRider.name)
    private readonly favourites: Model<FavouriteRiderDocument>,
  ) {}

  private assertCustomer(principal: PushDevicePrincipal) {
    if (!principal?.companyId || !principal?.principalId) {
      throw new ForbiddenException({ code: 'AUTH_REQUIRED', message: 'Sign in required.' });
    }
    if (principal.principalType !== 'customer') {
      throw new ForbiddenException({
        code: 'CUSTOMER_ONLY',
        message: 'Only customer accounts can manage favourite captains.',
      });
    }
  }

  private assertRider(principal: PushDevicePrincipal) {
    if (!principal?.companyId || !principal?.principalId) {
      throw new ForbiddenException({ code: 'AUTH_REQUIRED', message: 'Sign in required.' });
    }
    if (principal.principalType !== 'captain') {
      throw new ForbiddenException({
        code: 'RIDER_ONLY',
        message: 'Only captain accounts can read captain favourite stats.',
      });
    }
  }

  async listCustomerFavourites(principal: PushDevicePrincipal) {
    this.assertCustomer(principal);
    const items = await this.favourites
      .find({
        companyId: principal.companyId,
        customerId: principal.principalId,
        active: true,
      })
      .sort({ lastRideAt: -1, updatedAt: -1 })
      .limit(MAX_FAVOURITES_PER_CUSTOMER)
      .lean();

    return {
      items: items.map((row: any) => ({
        riderId: row.riderId,
        riderName: row.riderName || 'Kwiqdo Captain',
        vehicleClass: row.vehicleClass || '',
        totalTripsWith: Number(row.totalTripsWith ?? 1),
        lastRideAt: row.lastRideAt ? new Date(row.lastRideAt).toISOString() : null,
      })),
      limit: MAX_FAVOURITES_PER_CUSTOMER,
    };
  }

  async saveFavourite(
    principal: PushDevicePrincipal,
    riderId: string,
    meta?: { riderName?: string; vehicleClass?: string },
  ) {
    this.assertCustomer(principal);
    const cleanRiderId = String(riderId ?? '').trim();
    if (!cleanRiderId) {
      throw new BadRequestException({ code: 'RIDER_ID_REQUIRED', message: 'Captain ID is required.' });
    }

    const existing = await this.favourites.findOne({
      companyId: principal.companyId,
      customerId: principal.principalId,
      riderId: cleanRiderId,
    });

    if (!existing || !existing.active) {
      const count = await this.favourites.countDocuments({
        companyId: principal.companyId,
        customerId: principal.principalId,
        active: true,
      });
      if (count >= MAX_FAVOURITES_PER_CUSTOMER) {
        throw new BadRequestException({
          code: 'FAVOURITE_LIMIT_REACHED',
          message: `You can save up to ${MAX_FAVOURITES_PER_CUSTOMER} favourite captains.`,
        });
      }
    }

    const doc = await this.favourites.findOneAndUpdate(
      {
        companyId: principal.companyId,
        customerId: principal.principalId,
        riderId: cleanRiderId,
      },
      {
        $set: {
          active: true,
          lastRideAt: new Date(),
          ...(meta?.riderName ? { riderName: String(meta.riderName).trim().slice(0, 80) } : {}),
          ...(meta?.vehicleClass ? { vehicleClass: String(meta.vehicleClass).trim().slice(0, 40) } : {}),
        },
        $inc: { totalTripsWith: existing ? 0 : 1 },
      },
      { upsert: true, new: true },
    );

    const activeCount = await this.favourites.countDocuments({
      companyId: principal.companyId,
      customerId: principal.principalId,
      active: true,
    });

    return {
      isFavourite: true,
      activeCount,
      favourite: {
        riderId: doc.riderId,
        riderName: doc.riderName || 'Kwiqdo Captain',
        vehicleClass: doc.vehicleClass || '',
        totalTripsWith: doc.totalTripsWith,
      },
    };
  }

  async removeFavourite(principal: PushDevicePrincipal, riderId: string) {
    this.assertCustomer(principal);
    const cleanRiderId = String(riderId ?? '').trim();
    if (!cleanRiderId) {
      throw new BadRequestException({ code: 'RIDER_ID_REQUIRED', message: 'Captain ID is required.' });
    }
    await this.favourites.updateOne(
      {
        companyId: principal.companyId,
        customerId: principal.principalId,
        riderId: cleanRiderId,
      },
      { $set: { active: false } },
    );
    const activeCount = await this.favourites.countDocuments({
      companyId: principal.companyId,
      customerId: principal.principalId,
      active: true,
    });
    return { isFavourite: false, activeCount };
  }

  /** Anonymized count only — never leaks customer phone, email, or address. */
  async getCaptainStats(principal: PushDevicePrincipal) {
    this.assertRider(principal);
    const savedByCount = await this.favourites.countDocuments({
      companyId: principal.companyId,
      riderId: principal.principalId,
      active: true,
    });
    return { savedByCount };
  }

  /** Helper for Wave 0 exclusive favourite-captain dispatch. */
  async listPreferredRiderIds(
    companyId: string,
    customerId: string,
    vehicleClass?: string,
  ): Promise<string[]> {
    const query: Record<string, any> = { companyId, customerId, active: true };
    if (vehicleClass) {
      query.$or = [{ vehicleClass }, { vehicleClass: '' }];
    }
    const rows = await this.favourites
      .find(query)
      .sort({ lastRideAt: -1 })
      .limit(MAX_FAVOURITES_PER_CUSTOMER)
      .select({ riderId: 1 })
      .lean();
    return rows.map((r: any) => String(r.riderId)).filter(Boolean);
  }
}
