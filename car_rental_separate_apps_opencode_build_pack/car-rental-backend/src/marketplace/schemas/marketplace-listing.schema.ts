import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type MarketplaceListingDocument = HydratedDocument<MarketplaceListing>;

export const LISTING_STATUSES = ['draft', 'pending_review', 'live', 'paused', 'rejected', 'suspended'] as const;

/**
 * A listing is the marketplace-facing supply unit for any asset class from the
 * platform taxonomy (car, bike, bus, truck, equipment, ...). Tenant sellers may
 * link a real fleet vehicle; independent sellers store the vehicle snapshot on
 * the listing itself.
 */
@Schema({ timestamps: true, collection: 'marketplace_listings' })
export class MarketplaceListing {
  @Prop({ required: true, index: true }) listingId: string;
  @Prop({ required: true, index: true }) sellerId: string;
  @Prop({ required: true, index: true }) ownerCompanyId: string;
  @Prop() branchId?: string;
  @Prop({ required: true }) title: string;
  @Prop() description?: string;
  /** Asset class from catalog/taxonomy (car, bike, bus, truck, ...). */
  @Prop({ required: true, index: true }) assetClass: string;
  @Prop() categoryCode?: string;
  @Prop({ type: Object, default: {} }) location?: Record<string, any>;

  /** Derived geo fields (Chunk 1.1) - indexes declared in delivery-index-manifest.ts. */
  @Prop() lat?: number;
  @Prop() lng?: number;
  @Prop({ type: Object }) geo?: { type: string; coordinates: [number, number] };
  @Prop() h3r8?: string;
  @Prop() h3r9?: string;
  @Prop() geoSource?: string;
  @Prop() geoPrecision?: string;
  @Prop() geoAccuracyKm?: number;

  /** Set when a tenant seller lists one of its own fleet vehicles. */
  @Prop() vehicleId?: string;
  /** Snapshot shown to the public (registration, specs, ...). */
  @Prop({ type: Object, default: {} }) vehicleSnapshot?: Record<string, any>;
  /** Asset-class specific functional fields (validated by catalog/asset-class-specs). */
  @Prop({ type: Object, default: {} }) specs?: Record<string, any>;

  @Prop({ type: [String], default: [] }) images?: string[];
  @Prop() mainImage?: string;
  @Prop({ type: [Object], default: [] }) documents?: Record<string, any>[];

  @Prop({ type: Object, default: {} }) ratePlan?: Record<string, any>;
  /** One-way rental config: enabled, allowed drop-off branches, flat/per-km fee. */
  @Prop({ type: Object }) oneWay?: Record<string, any>;
  /** Instant book: bookings auto-confirm immediately without seller review. */
  @Prop({ default: false }) instantBook?: boolean;
  @Prop({ default: 0, min: 0 }) depositAmount?: number;
  @Prop({ default: 1 }) minDuration?: number;
  @Prop() maxDuration?: number;
  /** Minimum billable hours for sub-day hourly bookings. */
  @Prop({ default: 1, min: 1 }) minHours?: number;
  /** Cheapest daily-equivalent price from the rate plan (filter/sort/facets). */
  @Prop({ index: true }) effectiveDailyRate?: number;

  @Prop({ type: [Object], default: [] }) availability?: Record<string, any>[];
  @Prop({ type: [String], default: [] }) blockedDates?: string[];

  @Prop({ default: 'draft', enum: LISTING_STATUSES, index: true }) status: string;
  @Prop() moderationReason?: string;
  @Prop() reviewedBy?: string;
  @Prop() reviewedAt?: Date;

  @Prop({ type: [String], default: [] }) trustFlags?: string[];
  @Prop({ type: Object, default: {} }) stats?: Record<string, any>;
  @Prop() createdBy?: string;
}

export const MarketplaceListingSchema = SchemaFactory.createForClass(MarketplaceListing);
MarketplaceListingSchema.index({ ownerCompanyId: 1, assetClass: 1, status: 1 });
MarketplaceListingSchema.index({ sellerId: 1, status: 1 });
MarketplaceListingSchema.index({ status: 1, createdAt: -1 });
// Geo indexes (Chunk 1.1): keep names in sync with delivery-index-manifest.ts.
MarketplaceListingSchema.index({ geo: '2dsphere' }, { name: 'ix_marketplacelistings_geo_2dsphere' });
MarketplaceListingSchema.index({ h3r9: 1 }, { name: 'ix_marketplacelistings_h3r9' });
MarketplaceListingSchema.index({ h3r8: 1 }, { name: 'ix_marketplacelistings_h3r8' });
