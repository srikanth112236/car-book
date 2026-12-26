import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { BadRequestException } from '@nestjs/common';
import { HydratedDocument } from 'mongoose';
import { h3CellPair } from '../../geo/geo.util';

export type RiderAvailabilityDocument = HydratedDocument<RiderAvailability>;

export const RIDER_AVAILABILITY_STATUSES = ['ONLINE', 'IDLE', 'BUSY', 'OFFLINE', 'PAUSED'] as const;
export type RiderAvailabilityStatus = (typeof RIDER_AVAILABILITY_STATUSES)[number];

export interface RiderAvailabilityGeo {
  geo?: { type: 'Point'; coordinates: [number, number] };
  h3r8?: string;
  h3r9?: string;
}

/**
 * Derive GeoJSON `[lng, lat]` + H3 resolution-8/9 cells from raw coordinates.
 * Keeps `rideravailability.geo` / `.h3r9` / `.h3r8` ready for the dispatch
 * candidate lookup indexes (Chunk 3.1).
 */
export function buildRiderAvailabilityGeo(lat: number, lng: number): Required<RiderAvailabilityGeo> {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new BadRequestException('lat must be a number between -90 and 90');
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new BadRequestException('lng must be a number between -180 and 180');
  }
  const cells = h3CellPair(lat, lng);
  return {
    geo: { type: 'Point', coordinates: [lng, lat] },
    h3r8: cells.h3r8,
    h3r9: cells.h3r9,
  };
}

/**
 * Rider presence + current location (Chunk 3.1, collection `rideravailability`).
 * One row per rider (unique `riderId`). `geo` (2dsphere) and `h3r8`/`h3r9`
 * back dispatch candidate buckets; `lastHeartbeatAt` backs stale-GPS sweeps.
 * Index names match `delivery-index-manifest.ts`.
 */
@Schema({ timestamps: true, collection: 'rideravailability' })
export class RiderAvailability {
  @Prop({ required: true }) riderId: string;
  @Prop({ required: true }) companyId: string;
  @Prop({ required: true, enum: RIDER_AVAILABILITY_STATUSES, default: 'OFFLINE' }) status: string;
  @Prop({ default: false }) acceptingJobs: boolean;
  /** Captain opt-in for dedicated Hourly Rental requests (default false). */
  @Prop({ default: false }) acceptsHourlyRentals?: boolean;
  /** Captain radar pickup range preference in km (1..25). */
  @Prop({ min: 1, max: 25 }) preferredPickupRadiusKm?: number;
  /** Captain preferred outgoing trip distance bounds in km. */
  @Prop({ min: 0, max: 200 }) minTripKm?: number;
  @Prop({ min: 0, max: 500 }) maxTripKm?: number;
  /** Auto-detected active ride zone id from live GPS. */
  @Prop() currentZoneId?: string;
  @Prop({ type: Date, default: () => new Date() }) since: Date;
  @Prop({ type: Date }) lastHeartbeatAt?: Date;
  @Prop({ type: Date }) lastLocationAt?: Date;

  /** Current position (active-job only; never expose history to customers). */
  @Prop({ min: -90, max: 90 }) lat?: number;
  @Prop({ min: -180, max: 180 }) lng?: number;
  @Prop({ type: Object }) geo?: { type: string; coordinates: [number, number] };
  @Prop() h3r8?: string;
  @Prop() h3r9?: string;
  @Prop({ min: 0, max: 5000 }) accuracyM?: number;
  @Prop({ min: 0, max: 360 }) heading?: number;
  @Prop({ min: 0, max: 300 }) speedKph?: number;
  @Prop({ min: 0, max: 100 }) batteryPct?: number;
  @Prop({ enum: ['pwa', 'android', 'ios'] }) platform?: string;
  @Prop({ default: false }) stale: boolean;
  /** Rider device reported mocked/fake GPS (Track 4 ingestion sets this; gate blocks spoofed location). */
  @Prop({ default: false }) mockLocationFlagged: boolean;
  /** Highest accepted location `seq` for out-of-order ping suppression (Track 4). */
  @Prop({ type: Number, default: null }) lastSeq?: number | null;
  /** Last device that sent an accepted location ping (mid-job device-change guard). */
  @Prop() lastDeviceId?: string;
  /** Status to restore when a fresh ping arrives after stale auto-offline (Chunk 4.3). */
  @Prop() autoOfflineFromStatus?: string;
  @Prop({ type: Date }) offlineAt?: Date;
  /** Chunk 5.4 availability state machine metadata (pause/offline reasons, no PII). */
  @Prop({ type: Date }) pausedAt?: Date;
  @Prop() pausedFromStatus?: string;
  @Prop() pauseReason?: string;
  @Prop() offlineReason?: string;
  /** Latest Kalman-smoothed / route-snapped display location state (Chunk 4.4). */
  @Prop({ type: Object }) smoothedLocation?: Record<string, any>;
  /** Active SOS location sharing window (Chunk 5.3); ops zone rooms receive updates until then. */
  @Prop({ type: Date }) sosRaisedAt?: Date;
  @Prop({ type: Date }) sosActiveUntil?: Date;
  @Prop() sosEventId?: string;
  @Prop() sosJobId?: string;
  @Prop({ type: [String] }) sosZoneIds?: string[];
  /** Chunk 3.5 atomic accept state: active job/assignment + optimistic version. */
  @Prop() activeJobId?: string;
  @Prop() activeAssignmentId?: string;
  @Prop({ default: 0, min: 0 }) version: number;
  /** Controlled pilot ops import provenance (non-synthetic, audited). */
  @Prop({ type: Object }) opsImport?: Record<string, any>;
}

export const RiderAvailabilitySchema = SchemaFactory.createForClass(RiderAvailability);

// Derive GeoJSON + H3 cells from lat/lng when callers provide coordinates only.
RiderAvailabilitySchema.pre('validate', function () {
  const doc = this as any;
  const lat = doc.lat;
  const lng = doc.lng;
  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  ) {
    if (!doc.geo) doc.geo = { type: 'Point', coordinates: [lng, lat] };
    if (!doc.h3r9 || !doc.h3r8) {
      const cells = h3CellPair(lat, lng);
      if (!doc.h3r9) doc.h3r9 = cells.h3r9;
      if (!doc.h3r8) doc.h3r8 = cells.h3r8;
    }
  }
});

// Keep index names/keys in sync with delivery-index-manifest.ts (`rideravailability`).
RiderAvailabilitySchema.index({ riderId: 1 }, { unique: true, name: 'ux_rideravailability_rider' });
RiderAvailabilitySchema.index(
  { companyId: 1, status: 1, lastHeartbeatAt: 1 },
  { name: 'ix_rideravailability_company_status_heartbeat' },
);
RiderAvailabilitySchema.index({ geo: '2dsphere' }, { name: 'ix_rideravailability_geo_2dsphere' });
RiderAvailabilitySchema.index({ h3r9: 1 }, { name: 'ix_rideravailability_h3r9' });
RiderAvailabilitySchema.index({ h3r8: 1 }, { name: 'ix_rideravailability_h3r8' });
