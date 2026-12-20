import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';
import { MarketplaceListing, MarketplaceListingDocument } from '../schemas/marketplace-listing.schema';
import { MarketplacePool, MarketplacePoolDocument } from './marketplace-pool.schema';
import { EventsService } from '../../events/events.service';

const POOL_ASSET_CLASSES = ['car', 'bike'];

/**
 * Vehicle pooling (P4): shared-seat trips for cars and bikes.
 * Capacity is guaranteed by an atomic `$inc` guarded with `$expr`, so the last
 * seat can never be sold twice even under concurrent joins.
 */
@Injectable()
export class MarketplacePoolService {
  constructor(
    @InjectModel(MarketplacePool.name) private pools: Model<MarketplacePoolDocument>,
    @InjectModel(MarketplaceSeller.name) private sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(MarketplaceListing.name) private listings: Model<MarketplaceListingDocument>,
    private readonly audit: AuditLogService,
    @Optional() private readonly events?: EventsService,
  ) {}

  private async mySeller(user: AuthUser): Promise<any> {
    const rows: any[] = await this.sellers.find({ vendorUserIds: user.sub }).lean();
    if (rows.length) return rows[0];
    return this.sellers.findOne({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] }).lean();
  }

  async createPool(user: AuthUser, body: Record<string, any>) {
    const seller: any = await this.mySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    const listing: any = await this.listings.findOne({ listingId: String(body?.listingId || ''), sellerId: seller.sellerId }).lean();
    if (!listing) throw new NotFoundException('Listing not found');
    if (!POOL_ASSET_CLASSES.includes(String(listing.assetClass))) {
      throw new BadRequestException('Pooling is only available for cars and bikes');
    }
    if (listing.status !== 'live') throw new BadRequestException('Publish the listing before creating a pool');
    const departureAt = new Date(body?.departureAt);
    if (Number.isNaN(departureAt.getTime()) || departureAt <= new Date()) {
      throw new BadRequestException('departureAt must be a future date');
    }
    const pool = await this.pools.create({
      poolId: `pool_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      sellerId: seller.sellerId,
      ownerCompanyId: seller.ownerCompanyId,
      listingId: listing.listingId,
      assetClass: listing.assetClass,
      route: { from: body?.from ? String(body.from).slice(0, 120) : undefined, to: body?.to ? String(body.to).slice(0, 120) : undefined },
      departureAt,
      seatsTotal: Math.min(20, Math.max(1, Number(body?.seatsTotal) || 1)),
      seatsTaken: 0,
      pricePerSeat: Math.max(0, Number(body?.pricePerSeat) || 0),
      status: 'open',
      notes: body?.notes ? String(body.notes).slice(0, 500) : undefined,
      createdBy: user.sub,
    });
    await this.audit.write({
      companyId: seller.ownerCompanyId,
      actorId: user.sub,
      action: 'marketplace.pool.create',
      entity: 'marketplace.pool',
      entityId: String((pool as any)._id),
      after: { poolId: (pool as any).poolId, listingId: listing.listingId, seatsTotal: (pool as any).seatsTotal },
    });
    return pool;
  }

  /** Public pool availability for a listing - never exposes passenger details. */
  async listForListing(listingId: string) {
    const rows: any[] = await this.pools.find({ listingId: String(listingId), status: 'open' }).sort({ departureAt: 1 }).limit(20).lean();
    return rows.map((row) => ({
      poolId: row.poolId,
      assetClass: row.assetClass,
      route: row.route,
      departureAt: row.departureAt,
      seatsTotal: row.seatsTotal,
      seatsLeft: Math.max(0, Number(row.seatsTotal) - Number(row.seatsTaken)),
      pricePerSeat: row.pricePerSeat,
      notes: row.notes,
    }));
  }

  /** Public join: atomic capacity reservation, never oversells a seat. */
  async joinPool(poolId: string, body: Record<string, any>) {
    const name = String(body?.name || '').trim().slice(0, 120);
    const phone = String(body?.phone || '').replace(/\D/g, '').slice(-10);
    if (!name || !/^[6-9]\d{9}$/.test(phone)) throw new BadRequestException('A valid name and Indian mobile number are required');
    if (body?.consent !== true) throw new BadRequestException('Consent is required to join a pool');
    const seat = {
      seatId: `seat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      phone,
      customerId: body?.customerId ? String(body.customerId) : undefined,
      status: 'requested',
      joinedAt: new Date(),
    };
    const updated: any = await this.pools.findOneAndUpdate(
      { poolId: String(poolId), status: 'open', $expr: { $lt: ['$seatsTaken', '$seatsTotal'] } },
      { $inc: { seatsTaken: 1 }, $push: { seats: seat } },
      { new: true },
    );
    if (!updated) throw new BadRequestException('This pool is full or no longer open');
    await this.audit.write({
      companyId: String(updated.ownerCompanyId),
      actorId: 'public',
      action: 'marketplace.pool.seat-requested',
      entity: 'marketplace.pool',
      entityId: String(updated._id),
      after: { poolId: String(poolId), seatId: seat.seatId },
    });
    try {
      this.events?.publish('marketplace.pool.seat_joined', String(updated.ownerCompanyId), {
        sellerId: updated.sellerId,
        poolId: String(poolId),
        seatId: seat.seatId,
      });
    } catch {
      /* realtime is best-effort */
    }
    return {
      success: true,
      poolId: String(poolId),
      seatId: seat.seatId,
      seatsLeft: Math.max(0, Number(updated.seatsTotal) - Number(updated.seatsTaken)),
    };
  }

  async vendorSeats(user: AuthUser, poolId: string) {
    const seller: any = await this.mySeller(user);
    const pool: any = await this.pools.findOne({ poolId: String(poolId), sellerId: seller?.sellerId }).lean();
    if (!pool) throw new NotFoundException('Pool not found');
    return pool;
  }

  async listMine(user: AuthUser) {
    const seller: any = await this.mySeller(user);
    if (!seller) return [];
    return this.pools.find({ sellerId: seller.sellerId }).sort({ departureAt: -1 }).limit(100).lean();
  }

  async respondSeat(user: AuthUser, poolId: string, seatId: string, decision: string, reason?: string) {
    if (!['approved', 'declined'].includes(String(decision))) throw new BadRequestException('decision must be approved or declined');
    const seller: any = await this.mySeller(user);
    const pool: any = await this.pools.findOne({ poolId: String(poolId), sellerId: seller?.sellerId });
    if (!pool) throw new NotFoundException('Pool not found');
    const seats: any[] = pool.seats ?? [];
    const index = seats.findIndex((s) => s.seatId === seatId);
    if (index < 0) throw new NotFoundException('Seat not found');
    if (seats[index].status !== 'requested') throw new BadRequestException(`Seat is already '${seats[index].status}'`);
    seats[index] = { ...seats[index], status: decision, reason: reason ? String(reason).slice(0, 300) : undefined, respondedAt: new Date() };
    pool.seats = seats;
    pool.markModified?.('seats');
    await pool.save();
    if (decision === 'declined') await this.pools.updateOne({ _id: pool._id }, { $inc: { seatsTaken: -1 } });
    return { success: true, seatId, status: decision };
  }

  async setStatus(user: AuthUser, poolId: string, status: string) {
    const seller: any = await this.mySeller(user);
    const pool: any = await this.pools.findOne({ poolId: String(poolId), sellerId: seller?.sellerId });
    if (!pool) throw new NotFoundException('Pool not found');
    const allowed: Record<string, string[]> = { open: ['cancelled'], full: ['departed', 'cancelled'], departed: ['completed'], completed: [], cancelled: [] };
    if (!(allowed[pool.status] ?? []).includes(String(status))) {
      throw new BadRequestException(`Pool cannot move from '${pool.status}' to '${status}'`);
    }
    pool.status = status;
    await pool.save();
    if (status === 'departed') {
      try {
        this.events?.publish('marketplace.pool.departed', String(pool.ownerCompanyId), { sellerId: pool.sellerId, poolId: String(poolId) });
      } catch {
        /* realtime is best-effort */
      }
    }
    return { success: true, status };
  }
}
