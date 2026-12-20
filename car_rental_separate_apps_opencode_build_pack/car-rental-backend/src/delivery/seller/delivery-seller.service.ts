import {
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../../marketplace/schemas/marketplace-seller.schema';
import type { AdminListQueryDto } from '../contracts/admin.dto';
import type { DeliveryJobSummaryDto } from '../contracts/response.dto';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function escapeRegex(value: string): string {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Seller-owned delivery jobs (Chunk 7.3 security scope).
 *
 * Resolves the authenticated seller binding strictly inside the active staff
 * workspace (`ownerCompanyId` / `tenantId === user.companyId`). A vendor user
 * bound to a seller in another workspace cannot read that seller's jobs via a
 * different workspace token. Tenant-type sellers also see unassigned
 * tenant-owned jobs; sub-vendor/independent sellers only see jobs explicitly
 * addressed with their `sellerId`.
 */
@Injectable()
export class DeliverySellerService {
  constructor(
    @InjectModel(DeliveryJob.name) private readonly jobs: Model<DeliveryJobDocument>,
    @InjectModel(MarketplaceSeller.name)
    private readonly sellers: Model<MarketplaceSellerDocument>,
  ) {}

  private workspace(user: AuthUser): { companyId: string; userId: string } {
    const companyId = String(user?.companyId ?? '').trim();
    if (!companyId) throw new ForbiddenException('No company scope');
    const userId = String((user as any)?.sub ?? (user as any)?.id ?? '').trim();
    return { companyId, userId };
  }

  async resolveSeller(user: AuthUser): Promise<any> {
    const { companyId, userId } = this.workspace(user);
    const workspaceScope = [{ ownerCompanyId: companyId }, { tenantId: companyId }];
    if (userId) {
      const bound = plain(
        await this.sellers
          .findOne({ vendorUserIds: userId, $or: workspaceScope })
          .lean(),
      );
      if (bound) return bound;
    }
    const vendorRole = ['VENDOR_ADMIN', 'VENDOR_STAFF'].includes(
      String(user?.role ?? '').trim().toUpperCase(),
    );
    if (!vendorRole) {
      const byWorkspace = plain(
        await this.sellers.findOne({ $or: workspaceScope }).lean(),
      );
      if (byWorkspace) return byWorkspace;
    }
    throw new ForbiddenException({
      code: 'SELLER_ACCESS_DENIED',
      message: 'No seller workspace is bound to this account',
    });
  }

  async listJobs(
    user: AuthUser,
    query: AdminListQueryDto = {},
  ): Promise<DeliveryJobSummaryDto[]> {
    const seller = await this.resolveSeller(user);
    const companyId = String(seller?.ownerCompanyId ?? '').trim();
    const sellerId = String(seller?.sellerId ?? '').trim();
    if (!companyId || !sellerId) {
      throw new ForbiddenException({
        code: 'SELLER_ACCESS_DENIED',
        message: 'Seller workspace is incomplete',
      });
    }
    const sellerScope: Array<Record<string, any>> = [{ sellerId }];
    if (String(seller?.type ?? '') === 'tenant') {
      sellerScope.push(
        { sellerId: { $exists: false } },
        { sellerId: null },
        { sellerId: '' },
      );
    }
    const filter: Record<string, any> = { companyId };
    const and: Array<Record<string, any>> = [{ $or: sellerScope }];
    if (query?.status) filter.status = String(query.status).trim();
    if (query?.zoneId) {
      const zone = String(query.zoneId).trim();
      and.push({
        $or: [
          { 'pickup.zoneId': zone },
          { 'pricingSnapshot.pricingRuleSnapshot.zoneId': zone },
        ],
      });
    }
    if (query?.q) {
      const rx = { $regex: escapeRegex(String(query.q).trim().slice(0, 80)), $options: 'i' };
      and.push({ $or: [{ jobId: rx }, { jobNumber: rx }, { 'assignment.riderId': rx }] });
    }
    if (query?.from || query?.to) {
      const range: Record<string, any> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) range.$lte = new Date(query.to);
      filter.createdAt = range;
    }
    filter.$and = and;
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows: any[] = await this.jobs
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return (rows ?? []).map((row) => {
      const out: DeliveryJobSummaryDto = {
        jobId: String(row.jobId),
        jobNumber: String(row.jobNumber),
        status: String(row.status),
        vehicleClass: String(row.vehicleClass) as any,
        total: Number(row.pricingSnapshot?.total ?? row.payment?.amount ?? 0),
        ...(row.assignment?.riderId ? { riderId: String(row.assignment.riderId) } : {}),
        ...(iso(row.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
      };
      return out;
    });
  }
}
