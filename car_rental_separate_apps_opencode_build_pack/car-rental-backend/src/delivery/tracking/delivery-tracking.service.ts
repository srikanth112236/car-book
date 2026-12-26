import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DELIVERY_VEHICLE_CLASSES, type DeliveryVehicleClass } from '../contracts/common.dto';
import type { DeliveryTrackResponseDto } from '../contracts/delivery.dto';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { DeliveryMapService } from '../maps/delivery-map.service';
import { extractAddressGeo } from '../maps/delivery-map.geometry';
import {
  hashDeliveryTrackingToken,
  verifyDeliveryTrackingToken,
  type DeliveryTrackingTokenPayload,
} from './delivery-tracking-token.service';

export const DELIVERY_TRACK_LOCATION_STALE_MS = 30_000;

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function iso(value: unknown, fallback: Date = new Date()): string {
  const date = value instanceof Date ? value : new Date(String(value ?? ''));
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback.toISOString();
}

function areaLabel(address: any, fallback: string): string {
  const source = address && typeof address === 'object' ? address : {};
  const nested = source.address && typeof source.address === 'object' ? source.address : {};
  const locality = String(source.locality ?? source.area ?? nested.locality ?? nested.area ?? '').trim();
  const city = String(source.city ?? nested.city ?? '').trim();
  if (locality && city) return `${locality}, ${city}`;
  if (locality) return locality;
  const line = String(source.line1 ?? source.addressLine ?? nested.line1 ?? '').trim();
  if (line) return line;
  const pincode = String(source.pincode ?? nested.pincode ?? '').trim();
  if (pincode) return `PIN ${pincode}`;
  return fallback;
}

function numberOrUndefined(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function dateOrUndefined(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : undefined;
}

function nonEmptyRecord(value: unknown): Record<string, any> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, any>;
  return Object.keys(record).length > 0 ? record : null;
}

export function buildTrackProofStage(
  stage: 'pickup' | 'drop',
  rawProof: unknown,
  rawArrival: unknown,
): DeliveryTrackResponseDto['proofOfPickup'] | undefined {
  const proof = nonEmptyRecord(rawProof);
  const arrival = nonEmptyRecord(rawArrival);
  if (!proof && !arrival) return undefined;
  const otpVerified = proof?.otpVerified === true;
  const verified = otpVerified || proof?.verified === true || proof?.status === 'verified';
  const photoRefs = Array.isArray(proof?.photos)
    ? proof.photos
    : Array.isArray(proof?.photoIds)
      ? proof.photoIds
      : undefined;
  const hasSignature = Boolean(
    proof?.signatureId || proof?.signatureUrl || proof?.signatureHash || proof?.hasSignature === true,
  );
  const capturedAt = dateOrUndefined(proof?.capturedAt ?? proof?.verifiedAt ?? proof?.completedAt);
  const arrivalVerified = arrival?.verified === true;
  const arrivalDistanceM = numberOrUndefined(arrival?.distanceM);
  return {
    stage,
    status: verified ? 'verified' : 'pending',
    otpVerified,
    ...(photoRefs ? { photoCount: photoRefs.length } : {}),
    ...(hasSignature ? { hasSignature: true } : {}),
    ...(capturedAt ? { capturedAt } : {}),
    ...(arrivalVerified ? { arrivalVerified: true } : {}),
    ...(arrivalDistanceM !== undefined ? { arrivalDistanceM } : {}),
  };
}

/** Safe rider snapshot for the public tracking read model / realtime patch. */
export function buildTrackingRiderSnapshot(
  job: any,
): DeliveryTrackResponseDto['rider'] | undefined {
  const riderSource = job?.assignment?.rider ?? job?.rider ?? null;
  if (
    !riderSource ||
    typeof riderSource !== 'object' ||
    !riderSource.name ||
    !(DELIVERY_VEHICLE_CLASSES as readonly string[]).includes(String(riderSource.vehicleClass))
  ) {
    return undefined;
  }
  return {
    name: String(riderSource.name),
    vehicleClass: String(riderSource.vehicleClass) as DeliveryVehicleClass,
    ...(numberOrUndefined(riderSource.rating) !== undefined
      ? { rating: numberOrUndefined(riderSource.rating) }
      : {}),
    ...(riderSource.vehicleNumberMasked
      ? { vehicleNumberMasked: String(riderSource.vehicleNumberMasked) }
      : {}),
    ...(riderSource.phoneMasked ? { phoneMasked: String(riderSource.phoneMasked) } : {}),
  };
}

export function buildTrackingReceipt(
  job: any,
  now: Date = new Date(),
): DeliveryTrackResponseDto['receipt'] | undefined {
  const pricing =
    job?.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
  const total = numberOrUndefined(pricing.total ?? job?.total);
  if (total === undefined) return undefined;
  const timelineRaw = Array.isArray(job?.timeline) ? job.timeline : [];
  const deliveredTimeline = timelineRaw.find(
    (entry: any) => entry && typeof entry === 'object' && String(entry.status) === 'delivered',
  );
  if (!deliveredTimeline && !['delivered', 'closed'].includes(String(job.status))) return undefined;
  const payment =
    job.payment && typeof job.payment === 'object' ? (job.payment as Record<string, any>) : {};
  const deliveredAt =
    (deliveredTimeline?.at ? iso(deliveredTimeline.at, now) : undefined) ??
    dateOrUndefined(job.deliveredAt ?? job.completedAt);
  return {
    jobNumber: String(job.jobNumber),
    total,
    currency: String(payment.currency ?? 'INR'),
    paymentMode: String(payment.mode ?? 'prepaid'),
    paymentStatus: String(payment.status ?? 'pending'),
    ...(deliveredAt ? { deliveredAt } : {}),
    ...(payment.disclosure ? { paymentDisclosure: String(payment.disclosure) } : {}),
  };
}

export function buildTrackingActionState(job: any): {
  rating?: number;
  ratedAt?: string;
  cancellation?: Record<string, any>;
  dispute?: DeliveryTrackResponseDto['dispute'];
} {
  const ratingValue = numberOrUndefined(job?.rating);
  const ratedAt = dateOrUndefined(job?.ratedAt);
  const cancellation = nonEmptyRecord(job?.cancellation);
  const edgeCase = nonEmptyRecord(job?.edgeCase);
  const disputeSource = nonEmptyRecord(edgeCase?.dispute);
  return {
    ...(ratingValue !== undefined ? { rating: ratingValue } : {}),
    ...(ratedAt ? { ratedAt } : {}),
    ...(cancellation ? { cancellation } : {}),
    ...(disputeSource
      ? {
          dispute: {
            ...(disputeSource.latestDisputeId
              ? { disputeId: String(disputeSource.latestDisputeId) }
              : {}),
            ...(disputeSource.activeDisputeId
              ? { activeDisputeId: String(disputeSource.activeDisputeId) }
              : {}),
            ...(disputeSource.status ? { status: String(disputeSource.status) } : {}),
            ...(disputeSource.reason ? { reason: String(disputeSource.reason) } : {}),
            ...(dateOrUndefined(disputeSource.openedAt)
              ? { openedAt: dateOrUndefined(disputeSource.openedAt) }
              : {}),
          },
        }
      : {}),
  };
}

/**
 * Compact, safe tracking patch embedded in sequenced realtime events so the
 * customer page can apply assignment/proof/receipt/action changes live without
 * a reload. Never contains raw phone/address/lease/secret fields.
 */
export function buildTrackingRealtimePatch(
  job: any,
  now: Date = new Date(),
): Partial<DeliveryTrackResponseDto> {
  const status = String(job?.status ?? '');
  const rider = buildTrackingRiderSnapshot(job);
  const etaSec = numberOrUndefined(job?.etaSec);
  const arrivalSource =
    job?.arrival && typeof job.arrival === 'object' ? (job.arrival as Record<string, any>) : {};
  const proofOfPickup = buildTrackProofStage('pickup', job?.proofOfPickup, arrivalSource.pickup);
  const proofOfDrop = buildTrackProofStage('drop', job?.proofOfDrop, arrivalSource.drop);
  const receipt = buildTrackingReceipt(job, now);
  return {
    ...(status ? { status } : {}),
    ...(rider ? { rider } : {}),
    ...(etaSec !== undefined ? { etaSec } : {}),
    ...(proofOfPickup ? { proofOfPickup } : {}),
    ...(proofOfDrop ? { proofOfDrop } : {}),
    ...(receipt ? { receipt } : {}),
    ...buildTrackingActionState(job),
  };
}

/**
 * Guest tracking read model + resume authorization (Chunk 4.2).
 * Tracking tokens are HMAC-signed, job-scoped and expiring; every call verifies
 * the signature/expiry and then checks the current job's stored token hash so
 * rotated or revoked links cannot read status or replay events.
 */
@Injectable()
export class DeliveryTrackingService {
  constructor(
    @InjectModel(DeliveryJob.name)
    private readonly jobsModel: Model<DeliveryJobDocument>,
    @Optional() private readonly maps?: DeliveryMapService,
  ) {}

  async authorize(
    token: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<{
    payload: DeliveryTrackingTokenPayload;
    tokenHash: string;
    job: any;
  }> {
    const env = options.env ?? process.env;
    const now = options.now instanceof Date ? options.now : new Date();
    const raw = typeof token === 'string' ? token.trim() : '';
    if (!raw) throw new BadRequestException('Invalid tracking token');
    const payload = verifyDeliveryTrackingToken(raw, { now, env });
    const job = plain(
      await this.jobsModel
        .findOne({ companyId: payload.companyId, jobId: payload.jobId })
        .lean(),
    );
    if (!job) throw new NotFoundException('Delivery job not found');
    const tracking = job.tracking && typeof job.tracking === 'object' ? job.tracking : {};
    const tokenHash = hashDeliveryTrackingToken(raw);
    const storedHash = String(tracking.tokenHash ?? '');
    if (!storedHash || storedHash !== tokenHash) {
      throw new BadRequestException('Tracking token is no longer valid');
    }
    if (tracking.revokedAt) throw new BadRequestException('Tracking token has been revoked');
    const storedExpiry = tracking.expiresAt ? new Date(tracking.expiresAt).getTime() : NaN;
    if (Number.isFinite(storedExpiry) && storedExpiry <= now.getTime()) {
      throw new BadRequestException('Tracking token expired');
    }
    return { payload, tokenHash, job };
  }

  private async buildTrackResponse(
    job: any,
    now: Date,
    options: { env?: NodeJS.ProcessEnv } = {},
  ): Promise<DeliveryTrackResponseDto> {
    const timelineRaw = Array.isArray(job.timeline) ? job.timeline : [];
    const timeline = timelineRaw
      .filter((entry: any) => entry && typeof entry === 'object' && entry.status)
      .map((entry: any) => ({
        status: String(entry.status),
        at: iso(entry.at, now),
        ...(entry.note ? { note: String(entry.note) } : {}),
      }));
    const pricing = job.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
    const total = numberOrUndefined(pricing.total ?? job.total);

    const rider = buildTrackingRiderSnapshot(job);

    let riderLocation: DeliveryTrackResponseDto['riderLocation'] | undefined;
    const locationSource = job.riderLocation ?? job.assignment?.location ?? job.location ?? null;
    if (locationSource && typeof locationSource === 'object') {
      const lat = numberOrUndefined(locationSource.lat);
      const lng = numberOrUndefined(locationSource.lng);
      const updatedAtRaw =
        locationSource.updatedAt ?? locationSource.ts ?? locationSource.at ?? locationSource.recordedAt;
      const updatedAt = updatedAtRaw ? new Date(String(updatedAtRaw)) : null;
      if (
        lat !== undefined &&
        lng !== undefined &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180 &&
        updatedAt &&
        Number.isFinite(updatedAt.getTime())
      ) {
        const heading = numberOrUndefined(locationSource.heading);
        const accuracyM = numberOrUndefined(locationSource.accuracyM ?? locationSource.accuracy);
        riderLocation = {
          lat,
          lng,
          ...(heading !== undefined ? { heading } : {}),
          ...(accuracyM !== undefined ? { accuracyM } : {}),
          updatedAt: updatedAt.toISOString(),
          stale: now.getTime() - updatedAt.getTime() > DELIVERY_TRACK_LOCATION_STALE_MS,
        };
      }
    }

    const etaSec = numberOrUndefined(job.etaSec);
    const otpRequired = Boolean(job.otpRequired ?? job.pickupOtpRequired ?? true);
    const pickupGeo = this.maps ? extractAddressGeo(job.pickup) : null;
    const dropGeo = this.maps ? extractAddressGeo(job.drop) : null;
    let routePolyline: DeliveryTrackResponseDto['routePolyline'] | undefined;
    if (this.maps && pickupGeo && dropGeo) {
      try {
        const route = await this.maps.routePolyline(pickupGeo, dropGeo, {
          env: options.env ?? process.env,
          now: now.getTime(),
        });
        const points = route.points
          .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng))
          .slice(0, 33)
          .map((point) => ({ lat: point.lat, lng: point.lng }));
        if (points.length >= 2) {
          routePolyline = {
            source: route.source,
            ...(route.provider ? { provider: route.provider } : {}),
            approximate: Boolean(route.approximate),
            points,
          };
        }
      } catch {
        /* map geometry is additive; tracking status still returns */
      }
    }
    const arrivalSource =
      job.arrival && typeof job.arrival === 'object' ? (job.arrival as Record<string, any>) : {};
    const proofOfPickup = buildTrackProofStage('pickup', job.proofOfPickup, arrivalSource.pickup);
    const proofOfDrop = buildTrackProofStage('drop', job.proofOfDrop, arrivalSource.drop);
    const deliveredTimeline = timeline.find((entry) => entry.status === 'delivered');
    let receipt: DeliveryTrackResponseDto['receipt'] | undefined;
    if (
      total !== undefined &&
      (deliveredTimeline || ['delivered', 'closed'].includes(String(job.status)))
    ) {
      const payment = job.payment && typeof job.payment === 'object' ? (job.payment as Record<string, any>) : {};
      const deliveredAt =
        deliveredTimeline?.at ?? dateOrUndefined(job.deliveredAt ?? job.completedAt);
      receipt = {
        jobNumber: String(job.jobNumber),
        total,
        currency: String(payment.currency ?? 'INR'),
        paymentMode: String(payment.mode ?? 'prepaid'),
        paymentStatus: String(payment.status ?? 'pending'),
        ...(deliveredAt ? { deliveredAt } : {}),
        ...(payment.disclosure ? { paymentDisclosure: String(payment.disclosure) } : {}),
      };
    }
    const { rating: ratingValue, ratedAt, cancellation, dispute } = buildTrackingActionState(job);
    const payload: DeliveryTrackResponseDto = {
      jobId: String(job.jobId),
      jobNumber: String(job.jobNumber),
      status: String(job.status),
      ...(rider ? { rider } : {}),
      ...(riderLocation ? { riderLocation } : {}),
      pickupArea: areaLabel(job.pickup, 'Pickup location'),
      dropArea: areaLabel(job.drop, 'Drop location'),
      ...(etaSec !== undefined ? { etaSec } : {}),
      timeline,
      otpRequired,
      ...(total !== undefined ? { total } : {}),
      ...(pickupGeo ? { pickupGeo } : {}),
      ...(dropGeo ? { dropGeo } : {}),
      ...(routePolyline ? { routePolyline } : {}),
      ...(proofOfPickup ? { proofOfPickup } : {}),
      ...(proofOfDrop ? { proofOfDrop } : {}),
      ...(receipt ? { receipt } : {}),
      ...(ratingValue !== undefined ? { rating: ratingValue } : {}),
      ...(ratedAt ? { ratedAt } : {}),
      ...(cancellation ? { cancellation } : {}),
      ...(dispute ? { dispute } : {}),
    };
    return payload;
  }

  async getTracking(
    token: string,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<DeliveryTrackResponseDto> {
    const now = options.now instanceof Date ? options.now : new Date();
    const { job } = await this.authorize(token, { ...options, now });
    return this.buildTrackResponse(job, now, options);
  }
}
