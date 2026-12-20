import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { isPlatformAccount } from '../../common/auth/roles';
import { assetClassLabel } from '../../catalog/taxonomy';
import { Booking, BookingDocument } from '../../bookings/schemas/booking.schema';
import { Customer, CustomerDocument } from '../../crm/schemas/customer.schema';
import { MarketplaceListing, MarketplaceListingDocument } from '../schemas/marketplace-listing.schema';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';

const CANCELLED_STATUSES = new Set(['Cancelled', 'No Show', 'Refunded']);
const CONFIRMED_STATUSES = new Set([
  'Confirmed',
  'Driver Assigned',
  'Driver Accepted',
  'Driver Arrived',
  'Ride Started',
  'Ride In Progress',
  'Completed',
]);

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * Enterprise marketplace reporting + CSV export (Phase 9). Tenant admins see
 * their company scope; platform admins see all (or a selected companyId).
 */
@Injectable()
export class MarketplaceEnterpriseService {
  constructor(
    @InjectModel(Booking.name) private readonly bookings: Model<BookingDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    @InjectModel(MarketplaceSeller.name) private readonly sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(MarketplaceListing.name) private readonly listings: Model<MarketplaceListingDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private scopeFor(user: AuthUser, companyId?: string) {
    const platform = isPlatformAccount(user.companyId, user.isPlatformSuperAdmin === true);
    const scope = platform ? String(companyId || '').trim() : String(user.companyId);
    return { platform, scope };
  }

  private async bookingRows(scope: string) {
    const filter: Record<string, any> = { marketplace: true };
    if (scope) filter.companyId = scope;
    return this.bookings
      .find(filter)
      .select(
        'bookingNumber status assetClass sellerId customerId companyId pricingSnapshot paymentSummary commissionSnapshot scheduledAt createdAt completedAt',
      )
      .sort({ createdAt: -1 })
      .limit(5000)
      .lean()
      .catch(() => []);
  }

  private async sellerNames(sellerIds: string[]): Promise<Map<string, string>> {
    if (!sellerIds.length) return new Map();
    const rows: any[] = await this.sellers
      .find({ sellerId: { $in: sellerIds } })
      .select('sellerId displayName')
      .lean()
      .catch(() => []);
    return new Map(rows.map((row) => [String(row.sellerId), String(row.displayName || row.sellerId)]));
  }

  private totalOf(row: any): number {
    return round2(Number(row?.pricingSnapshot?.total ?? row?.paymentSummary?.grandTotal ?? 0));
  }

  private commissionOf(row: any): number {
    return round2(Number(row?.commissionSnapshot?.commissionAmount ?? 0));
  }

  async overview(user: AuthUser, companyIdQuery?: string) {
    const { platform, scope } = this.scopeFor(user, companyIdQuery);
    const rows: any[] = await this.bookingRows(scope);
    const sellerIds = [...new Set(rows.map((row) => String(row.sellerId || '')).filter(Boolean))];
    const sellerById = await this.sellerNames(sellerIds);

    const sellerFilter: Record<string, any> = scope
      ? { $or: [{ ownerCompanyId: scope }, { tenantId: scope }] }
      : {};
    const sellerDocs: any[] = await this.sellers
      .find({ ...sellerFilter, status: 'approved', marketplaceEnabled: true })
      .select('sellerId')
      .lean()
      .catch(() => []);
    const scopedSellerIds = sellerDocs.map((seller) => String(seller.sellerId));
    const [liveListings, pendingReview] = await Promise.all([
      scopedSellerIds.length
        ? this.listings.countDocuments({ status: 'live', sellerId: { $in: scopedSellerIds } }).catch(() => 0)
        : Promise.resolve(0),
      this.listings
        .countDocuments({
          status: 'pending_review',
          ...(scope ? { ownerCompanyId: scope } : {}),
        })
        .catch(() => 0),
    ]);

    let gmv = 0;
    let completedGmv = 0;
    let commissionEarned = 0;
    let confirmedCount = 0;
    const statusBreakdown: Record<string, number> = {};
    const byClass = new Map<string, { bookings: number; gmv: number }>();
    const monthMap = new Map<string, { month: string; total: number; count: number }>();
    const sellerAgg = new Map<string, { sellerId: string; bookings: number; gmv: number; commission: number }>();

    for (const row of rows) {
      const status = String(row.status || 'Pending');
      statusBreakdown[status] = (statusBreakdown[status] || 0) + 1;
      const total = this.totalOf(row);
      const commission = this.commissionOf(row);
      const cancelled = CANCELLED_STATUSES.has(status);
      const assetClass = String(row.assetClass || 'car');
      const cls = byClass.get(assetClass) || { bookings: 0, gmv: 0 };
      cls.bookings += 1;
      if (!cancelled) {
        cls.gmv = round2(cls.gmv + total);
        gmv = round2(gmv + total);
        commissionEarned = round2(commissionEarned + commission);
      }
      byClass.set(assetClass, cls);
      if (CONFIRMED_STATUSES.has(status)) confirmedCount += 1;
      if (status === 'Completed') completedGmv = round2(completedGmv + total);

      if (!cancelled) {
        const sellerId = String(row.sellerId || 'unknown');
        const agg = sellerAgg.get(sellerId) || { sellerId, bookings: 0, gmv: 0, commission: 0 };
        agg.bookings += 1;
        agg.gmv = round2(agg.gmv + total);
        agg.commission = round2(agg.commission + commission);
        sellerAgg.set(sellerId, agg);
      }

      if (row.createdAt) {
        const created = new Date(row.createdAt);
        if (Number.isFinite(created.getTime())) {
          const key = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}`;
          const bucket = monthMap.get(key) || { month: key, total: 0, count: 0 };
          bucket.count += 1;
          if (!cancelled) bucket.total = round2(bucket.total + total);
          monthMap.set(key, bucket);
        }
      }
    }

    const nonCancelled = rows.filter((row) => !CANCELLED_STATUSES.has(String(row.status || ''))).length;
    const cancelledCount = rows.length - nonCancelled;
    const topSellers = [...sellerAgg.values()]
      .map((row) => ({
        ...row,
        displayName: sellerById.get(row.sellerId) || row.sellerId,
      }))
      .sort((a, b) => b.gmv - a.gmv || b.bookings - a.bookings)
      .slice(0, 8);
    const monthly = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month)).slice(-12);

    return {
      generatedAt: new Date().toISOString(),
      currency: 'INR',
      scope: { type: platform ? 'platform' : 'tenant', companyId: scope || null },
      totals: {
        bookings: rows.length,
        confirmedBookings: confirmedCount,
        liveListings,
        activeSellers: sellerDocs.length,
        pendingReview,
        gmv,
        completedGmv,
        commissionEarned,
        avgBookingValue: nonCancelled > 0 ? round2(gmv / nonCancelled) : 0,
        cancellationRatePct: rows.length > 0 ? Math.round((cancelledCount / rows.length) * 1000) / 10 : 0,
      },
      statusBreakdown,
      byAssetClass: [...byClass.entries()]
        .map(([assetClass, value]) => ({ assetClass, label: assetClassLabel(assetClass), ...value }))
        .sort((a, b) => b.gmv - a.gmv || b.bookings - a.bookings),
      topSellers,
      monthly,
    };
  }

  async bookingsCsv(user: AuthUser, companyIdQuery?: string): Promise<string> {
    const { platform, scope } = this.scopeFor(user, companyIdQuery);
    const rows: any[] = await this.bookingRows(scope);
    const sellerIds = [...new Set(rows.map((row) => String(row.sellerId || '')).filter(Boolean))];
    const sellerById = await this.sellerNames(sellerIds);
    const customerIds = [...new Set(rows.map((row) => String(row.customerId || '')).filter(Boolean))];
    const customers: any[] = customerIds.length
      ? await this.customers.find({ _id: { $in: customerIds } }).select('name').lean().catch(() => [])
      : [];
    const customerById = new Map((customers as any[]).map((row) => [String(row._id), String(row.name || '')]));

    const header = [
      'Booking Number',
      'Status',
      'Asset Class',
      'Seller',
      'Customer',
      'Scheduled At',
      'Total (INR)',
      'Commission (INR)',
      'Created At',
    ];
    const lines = [header.map(csvCell).join(',')];
    let csvRows = 0;
    for (const row of rows) {
      csvRows += 1;
      lines.push(
        [
          row.bookingNumber,
          row.status,
          assetClassLabel(String(row.assetClass || 'car')),
          sellerById.get(String(row.sellerId || '')) || row.sellerId || '',
          customerById.get(String(row.customerId || '')) || '',
          row.scheduledAt ? new Date(row.scheduledAt).toISOString() : '',
          CANCELLED_STATUSES.has(String(row.status || '')) ? 0 : this.totalOf(row),
          CANCELLED_STATUSES.has(String(row.status || '')) ? 0 : this.commissionOf(row),
          row.createdAt ? new Date(row.createdAt).toISOString() : '',
        ]
          .map(csvCell)
          .join(','),
      );
    }
    await this.audit
      ?.write({
        companyId: scope || user.companyId,
        actorId: user.sub,
        action: 'marketplace.enterprise.export',
        entity: 'report',
        entityId: scope || 'platform',
        after: { rows: csvRows, format: 'csv' },
      })
      .catch(() => undefined);
    return `${lines.join('\r\n')}\r\n`;
  }
}
