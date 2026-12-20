import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MarketplaceSellerDocument = HydratedDocument<MarketplaceSeller>;

export const SELLER_TYPES = ['tenant', 'sub_vendor', 'independent'] as const;
export const SELLER_STATUSES = [
  'draft',
  'pending_kyc',
  'under_review',
  'approved',
  'suspended',
  'rejected',
] as const;

/**
 * A marketplace seller is a supply-side participant. Three shapes share this
 * one collection:
 * - `tenant`: an existing rental company opted in to the marketplace.
 * - `sub_vendor`: a company created under a tenant (`parentSellerId`).
 * - `independent`: a standalone company with its own workspace.
 * `ownerCompanyId` is the data-scope key used by every marketplace query.
 */
@Schema({ timestamps: true, collection: 'marketplace_sellers' })
export class MarketplaceSeller {
  @Prop({ required: true, index: true }) sellerId: string;
  @Prop({ required: true, unique: true, lowercase: true, trim: true }) slug: string;
  @Prop({ required: true, trim: true }) displayName: string;
  @Prop() legalName?: string;
  @Prop({ default: 'tenant', enum: SELLER_TYPES, index: true }) type: string;
  /** Scope key. For tenant sellers this is the tenant companyId. */
  @Prop({ required: true, index: true }) ownerCompanyId: string;
  /** Tenant this seller belongs to (tenant and sub_vendor sellers). */
  @Prop({ index: true }) tenantId?: string;
  /** Parent seller for sub-vendors. Immutable after creation. */
  @Prop({ index: true }) parentSellerId?: string;

  @Prop() gstin?: string;
  @Prop() pan?: string;
  @Prop() contactName?: string;
  @Prop() phone?: string;
  @Prop() email?: string;
  @Prop({ type: Object, default: {} }) address?: Record<string, any>;

  @Prop({ default: 'draft', enum: SELLER_STATUSES, index: true }) status: string;
  @Prop() statusReason?: string;
  @Prop() statusChangedAt?: Date;

  @Prop({ type: [Object], default: [] }) kycDocs?: Record<string, any>[];
  @Prop() kycVerifiedAt?: Date;
  @Prop() agreementSignedAt?: Date;

  @Prop({ default: 'bank', enum: ['bank', 'upi'] }) payoutMethod: string;
  /** Masked display only - never the full account number. */
  @Prop({ type: Object, default: {} }) payoutDetails?: Record<string, any>;
  @Prop() commissionRuleId?: string;

  @Prop({ default: false, index: true }) marketplaceEnabled: boolean;
  @Prop({ type: [String], default: [] }) pickupBranches?: string[];

  @Prop({ default: 0, min: 0, max: 5 }) rating: number;
  @Prop({ type: [String], default: [] }) trustFlags?: string[];
  @Prop({ type: Object, default: {} }) stats?: Record<string, any>;

  @Prop() createdBy?: string;
  /** Per-seller cancellation windows (validated on write). */
  @Prop({ type: Object }) cancellationPolicy?: Record<string, any>;
  /** Verified e-sign record for the seller agreement (Wave F/G). */
  @Prop({ type: Object }) agreement?: Record<string, any>;
  /** Users (VENDOR_ADMIN / VENDOR_STAFF) bound to this seller workspace. */
  @Prop({ type: [String], default: [], index: true }) vendorUserIds?: string[];
}

export const MarketplaceSellerSchema = SchemaFactory.createForClass(MarketplaceSeller);
MarketplaceSellerSchema.index({ ownerCompanyId: 1, type: 1, status: 1 });
MarketplaceSellerSchema.index({ tenantId: 1, parentSellerId: 1 });
MarketplaceSellerSchema.index({ status: 1, createdAt: -1 });
