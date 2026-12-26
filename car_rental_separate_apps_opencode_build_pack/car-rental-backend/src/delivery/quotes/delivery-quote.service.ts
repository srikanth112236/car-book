import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { DeliveryQuoteRequestDto, DeliveryQuoteResponseDto } from '../contracts/delivery.dto';
import { DELIVERY_VEHICLE_CLASSES, type DeliveryVehicleClass } from '../contracts/common.dto';
import { DeliveryPricingRule, DeliveryPricingRuleDocument } from '../admin/schemas/delivery-pricing-rule.schema';
import { DeliveryAddressService, type ResolvedDeliveryAddress } from '../address/delivery-address.service';
import { DeliveryServiceabilityService } from '../serviceability/delivery-serviceability.service';
import { assertValidParcelForServiceability, parcelMeasurements } from '../serviceability/serviceability-rules';
import { DeliveryQuote, DeliveryQuoteDocument } from './delivery-quote.schema';
import { buildDeliveryQuote, type QuotePricingRule } from './quote-engine';

const QUOTE_TTL_DEFAULT_SECONDS = 300;
const QUOTE_TTL_MAX_SECONDS = 3600;
const VEHICLE_CLASS_SET = new Set<string>(DELIVERY_VEHICLE_CLASSES);

export interface CreateQuoteOptions {
  companyId?: string;
  now?: Date;
  ttlSeconds?: number;
  env?: NodeJS.ProcessEnv;
}

export interface VerifyQuoteOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface ConsumeQuoteOptions extends VerifyQuoteOptions {
  bookingId?: string;
  /** Optional transaction session (Chunk 2.7: atomic booking with job creation). */
  session?: any;
}

export interface DeliveryQuoteTokenPayload {
  v: 1;
  quoteId: string;
  companyId: string;
  zoneId: string;
  dropZoneId?: string;
  vehicleClass: string;
  subtotal: number;
  taxPct: number;
  tax: number;
  total: number;
  iat: number;
  exp: number;
}

export interface VerifiedDeliveryQuote {
  quoteId: string;
  companyId: string;
  zoneId: string;
  dropZoneId?: string;
  vehicleClass: DeliveryVehicleClass;
  pickup: ResolvedDeliveryAddress;
  drop: ResolvedDeliveryAddress;
  parcel: Record<string, any>;
  distanceKm: number;
  durationMin: number;
  approximate: boolean;
  distanceSource: string;
  lineItems: Array<{ code: string; label: string; amount: number }>;
  subtotal: number;
  taxPct: number;
  tax: number;
  total: number;
  payoutPreview: number;
  pricingRuleSnapshot: Record<string, any>;
  cancellationSchedule: Array<Record<string, any>>;
  insurance: Record<string, any>;
  capacityFitConfirmed: boolean;
  expiresAt: string;
  usedAt: string | null;
  pickupSlotAt?: string;
  quoteToken: string;
}

export function deliveryQuoteTtlSeconds(env: NodeJS.ProcessEnv = process.env, override?: number): number {
  const raw = override ?? env?.DELIVERY_QUOTE_TTL_SECONDS;
  if (raw === undefined || raw === null || String(raw).trim() === '') return QUOTE_TTL_DEFAULT_SECONDS;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return QUOTE_TTL_DEFAULT_SECONDS;
  return Math.min(QUOTE_TTL_MAX_SECONDS, Math.max(1, Math.trunc(n)));
}

/**
 * Transparent delivery quote engine + signed token TTL + one-use persistence
 * (Chunk 2.4, collection `deliveryquotes`).
 */
@Injectable()
export class DeliveryQuoteService {
  constructor(
    @InjectModel(DeliveryQuote.name) private readonly quotes: Model<DeliveryQuoteDocument>,
    @InjectModel(DeliveryPricingRule.name) private readonly pricingRules: Model<DeliveryPricingRuleDocument>,
    private readonly serviceability: DeliveryServiceabilityService,
    private readonly addresses: DeliveryAddressService,
  ) {}

  private secret(env: NodeJS.ProcessEnv = process.env): string {
    const configured = env.DELIVERY_QUOTE_SECRET || env.MARKETPLACE_QUOTE_SECRET || env.PUBLIC_BOOKING_SECRET;
    if (configured) return String(configured);
    if (String(env.NODE_ENV || '').toLowerCase() === 'production') {
      throw new ServiceUnavailableException('DELIVERY_QUOTE_SECRET is not configured');
    }
    return 'dev-delivery-quote-secret';
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private signPayload(payload: DeliveryQuoteTokenPayload, env: NodeJS.ProcessEnv): string {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.secret(env)).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  private parseAndVerifyToken(token: string, env: NodeJS.ProcessEnv): DeliveryQuoteTokenPayload {
    if (typeof token !== 'string' || token.length < 10 || token.length > 4096) {
      throw new BadRequestException('Invalid quote token');
    }
    const parts = token.split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) throw new BadRequestException('Invalid quote token');
    const [body, sig] = parts;
    const expected = createHmac('sha256', this.secret(env)).update(body).digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new BadRequestException('Invalid quote token');
    let parsed: any;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid quote token');
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.v !== 1 ||
      typeof parsed.quoteId !== 'string' ||
      !parsed.quoteId ||
      typeof parsed.companyId !== 'string' ||
      typeof parsed.zoneId !== 'string' ||
      typeof parsed.vehicleClass !== 'string' ||
      !Number.isFinite(Number(parsed.subtotal)) ||
      !Number.isFinite(Number(parsed.taxPct)) ||
      !Number.isFinite(Number(parsed.tax)) ||
      !Number.isFinite(Number(parsed.total)) ||
      !Number.isFinite(Number(parsed.exp)) ||
      !Number.isFinite(Number(parsed.iat))
    ) {
      throw new BadRequestException('Invalid quote token');
    }
    return parsed as DeliveryQuoteTokenPayload;
  }

  private isRuleActive(rule: any, now: Date): boolean {
    if (rule?.active === false) return false;
    const nowMs = now.getTime();
    if (rule?.activeFrom !== undefined && rule?.activeFrom !== null) {
      const from = new Date(rule.activeFrom).getTime();
      if (Number.isFinite(from) && nowMs < from) return false;
      if (!Number.isFinite(from)) return false;
    }
    if (rule?.activeTo !== undefined && rule?.activeTo !== null) {
      const to = new Date(rule.activeTo).getTime();
      if (Number.isFinite(to) && nowMs > to) return false;
      if (!Number.isFinite(to)) return false;
    }
    return true;
  }

  private pickRule(rules: any[], now: Date): any | null {
    const active = rules.filter((rule) => this.isRuleActive(rule, now));
    if (active.length === 0) return null;
    active.sort((a, b) => {
      const aFrom = a.activeFrom ? new Date(a.activeFrom).getTime() : 0;
      const bFrom = b.activeFrom ? new Date(b.activeFrom).getTime() : 0;
      return bFrom - aFrom || String(a.ruleId ?? '').localeCompare(String(b.ruleId ?? ''));
    });
    return active[0];
  }

  private snapshotRule(rule: any): Record<string, any> {
    const src = typeof rule?.toObject === 'function' ? rule.toObject() : rule;
    return {
      ruleId: src.ruleId,
      companyId: src.companyId,
      zoneId: src.zoneId,
      vehicleClass: src.vehicleClass,
      baseFare: Number(src.baseFare ?? 0),
      perKm: Number(src.perKm ?? 0),
      minKm: Number(src.minKm ?? 1),
      weightSlabs: (src.weightSlabs ?? []).map((s: any) => ({ upToKg: Number(s.upToKg), fee: Number(s.fee) })),
      volumeSlabs: (src.volumeSlabs ?? []).map((s: any) => ({ upToKg: Number(s.upToKg), fee: Number(s.fee) })),
      loadingFee: Number(src.loadingFee ?? 0),
      helperFee: Number(src.helperFee ?? 0),
      waitingFeePerMin: Number(src.waitingFeePerMin ?? 0),
      fragileFee: Number(src.fragileFee ?? 0),
      coldChainFee: Number(src.coldChainFee ?? 0),
      nightFee: Number(src.nightFee ?? 0),
      platformFee: Number(src.platformFee ?? 0),
      taxPct: Number(src.taxPct ?? 0),
      cancellationPolicy: (src.cancellationPolicy ?? []).map((ruleItem: any) => ({
        stage: ruleItem.stage,
        feeType: ruleItem.feeType,
        ...(ruleItem.feeValue !== undefined ? { feeValue: Number(ruleItem.feeValue) } : {}),
      })),
      commissionPct: Number(src.commissionPct ?? 0),
      ...(src.activeFrom ? { activeFrom: new Date(src.activeFrom).toISOString() } : {}),
      ...(src.activeTo ? { activeTo: new Date(src.activeTo).toISOString() } : {}),
      active: src.active !== false,
    };
  }

  async createQuote(
    input: DeliveryQuoteRequestDto | Record<string, any>,
    options: CreateQuoteOptions = {},
  ): Promise<DeliveryQuoteResponseDto> {
    const env = options.env ?? process.env;
    const now = options.now ?? new Date();
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('Quote request body is required');
    }
    const vehicleClass = String((input as any).vehicleClass || '').trim().toUpperCase() as DeliveryVehicleClass;
    if (!VEHICLE_CLASS_SET.has(vehicleClass)) {
      throw new BadRequestException(`vehicleClass must be one of ${DELIVERY_VEHICLE_CLASSES.join(', ')}`);
    }
    const parcelInput = assertValidParcelForServiceability((input as any).parcel);
    const serviceability = await this.serviceability.check(input, { companyId: options.companyId });
    if (!serviceability.serviceable) {
      throw new UnprocessableEntityException({
        code: 'NOT_SERVICEABLE',
        reasonCode: serviceability.reasonCode,
        message: `Delivery is not serviceable${serviceability.reasonCode ? `: ${serviceability.reasonCode}` : ''}`,
      });
    }
    if (!serviceability.eligibleVehicleClasses.includes(vehicleClass)) {
      throw new UnprocessableEntityException({
        code: 'VEHICLE_CLASS_NOT_ELIGIBLE',
        message: `Vehicle class ${vehicleClass} is not eligible for this delivery`,
        eligibleVehicleClasses: serviceability.eligibleVehicleClasses,
      });
    }
    if (!serviceability.companyId || !serviceability.pickupZoneId) {
      throw new UnprocessableEntityException({
        code: 'ZONE_UNRESOLVED',
        message: 'Could not resolve the pickup service zone for pricing',
      });
    }
    const companyId = String(serviceability.companyId);
    const zoneId = String(serviceability.pickupZoneId);
    const dropZoneId = serviceability.dropZoneId ? String(serviceability.dropZoneId) : undefined;
    const ruleRows: any[] = (await this.pricingRules.find({ companyId, zoneId, vehicleClass, active: true }).lean()) ?? [];
    const rule = this.pickRule(ruleRows, now);
    if (!rule) {
      throw new UnprocessableEntityException({
        code: 'PRICING_RULE_UNAVAILABLE',
        message: `No active pricing rule for zone ${zoneId} and vehicle class ${vehicleClass}`,
      });
    }
    const ruleSnapshot = this.snapshotRule(rule);
    const measurements = parcelMeasurements(parcelInput);
    const parcelSnapshot = {
      category: parcelInput.category,
      description: parcelInput.description,
      weightKg: parcelInput.weightKg,
      quantity: Math.max(1, Math.trunc(Number((input as any).parcel?.quantity) || 1)),
      volumeCbm: measurements.volumeCbm,
      dimensionsCm: parcelInput.dimensionsCm,
      maxDimensionCm: measurements.maxDimensionCm,
      ...((input as any).parcel?.declaredValue !== undefined ? { declaredValue: Number((input as any).parcel.declaredValue) } : {}),
      fragile: (input as any).parcel?.fragile === true,
      coldChain: (input as any).parcel?.coldChain === true,
      loadingHelp: (input as any).parcel?.loadingHelp === true,
      prohibitedAttestation: parcelInput.prohibitedAttestation === true,
    };
    const pair = this.addresses.validateAddressPair((input as any).pickup, (input as any).drop);
    const calc = buildDeliveryQuote({
      distanceKm: Number(serviceability.distanceKm ?? 0),
      rule: ruleSnapshot as QuotePricingRule,
      parcel: parcelSnapshot,
      pickupSlotAt: (input as any).pickupSlotAt,
      env,
    });

    const quoteId = `dq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const ttlSeconds = deliveryQuoteTtlSeconds(env, options.ttlSeconds);
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const payload: DeliveryQuoteTokenPayload = {
      v: 1,
      quoteId,
      companyId,
      zoneId,
      ...(dropZoneId ? { dropZoneId } : {}),
      vehicleClass,
      subtotal: calc.subtotal,
      taxPct: calc.taxPct,
      tax: calc.tax,
      total: calc.total,
      iat: now.getTime(),
      exp: expiresAt.getTime(),
    };
    const quoteToken = this.signPayload(payload, env);
    const quoteTokenHash = this.hashToken(quoteToken);
    const expiresAtIso = expiresAt.toISOString();
    await this.quotes.create({
      quoteId,
      quoteTokenHash,
      companyId,
      pickup: pair.pickup,
      drop: pair.drop,
      distanceKm: Number(serviceability.distanceKm ?? 0),
      durationMin: Number(serviceability.durationMin ?? 0),
      approximate: Boolean(serviceability.approximate),
      distanceSource: String(serviceability.distanceSource ?? 'unknown'),
      vehicleClass,
      parcel: parcelSnapshot,
      lineItems: calc.lineItems,
      subtotal: calc.subtotal,
      taxPct: calc.taxPct,
      tax: calc.tax,
      total: calc.total,
      payoutPreview: calc.riderPayoutPreview,
      pricingRuleSnapshot: ruleSnapshot,
      cancellationSchedule: calc.cancellationSchedule,
      insurance: calc.insurance,
      capacityFitConfirmed: true,
      pickupZoneId: zoneId,
      ...(dropZoneId ? { dropZoneId } : {}),
      ...((input as any).pickupSlotAt ? { pickupSlotAt: new Date((input as any).pickupSlotAt) } : {}),
      expiresAt,
      createdBy: 'public',
    });

    return {
      quoteId,
      quoteToken,
      expiresAt: expiresAtIso,
      vehicleClass,
      distanceKm: Number(serviceability.distanceKm ?? 0),
      durationMin: Number(serviceability.durationMin ?? 0),
      approximate: Boolean(serviceability.approximate),
      distanceSource: String(serviceability.distanceSource ?? 'unknown'),
      lineItems: calc.lineItems,
      subtotal: calc.subtotal,
      taxPct: calc.taxPct,
      tax: calc.tax,
      total: calc.total,
      cancellationSchedule: calc.cancellationSchedule,
      insurance: calc.insurance,
      capacityFitConfirmed: true,
      riderPayoutPreview: calc.riderPayoutPreview,
    };
  }

  private toVerified(record: any, token: string): VerifiedDeliveryQuote {
    return {
      quoteId: record.quoteId,
      companyId: record.companyId,
      zoneId: record.pickupZoneId ?? record.zoneId ?? '',
      ...(record.dropZoneId ? { dropZoneId: record.dropZoneId } : {}),
      vehicleClass: record.vehicleClass,
      pickup: record.pickup,
      drop: record.drop,
      parcel: record.parcel,
      distanceKm: Number(record.distanceKm ?? 0),
      durationMin: Number(record.durationMin ?? 0),
      approximate: Boolean(record.approximate),
      distanceSource: String(record.distanceSource ?? 'unknown'),
      lineItems: record.lineItems ?? [],
      subtotal: Number(record.subtotal ?? 0),
      taxPct: Number(record.taxPct ?? 0),
      tax: Number(record.tax ?? 0),
      total: Number(record.total ?? 0),
      payoutPreview: Number(record.payoutPreview ?? 0),
      pricingRuleSnapshot: record.pricingRuleSnapshot ?? {},
      cancellationSchedule: record.cancellationSchedule ?? [],
      insurance: record.insurance ?? {},
      capacityFitConfirmed: Boolean(record.capacityFitConfirmed),
      expiresAt: new Date(record.expiresAt).toISOString(),
      usedAt: record.usedAt ? new Date(record.usedAt).toISOString() : null,
      ...(record.pickupSlotAt ? { pickupSlotAt: new Date(record.pickupSlotAt).toISOString() } : {}),
      quoteToken: token,
    };
  }

  /** Verify signature + stored hash + expiry + unused state. Read-only (does not mark used). */
  async verifyQuoteToken(token: string, options: VerifyQuoteOptions = {}): Promise<VerifiedDeliveryQuote> {
    const env = options.env ?? process.env;
    const now = options.now ?? new Date();
    const payload = this.parseAndVerifyToken(token, env);
    if (payload.exp <= now.getTime()) throw new BadRequestException('Quote token expired');
    const record: any = await this.quotes.findOne({ quoteId: payload.quoteId }).lean();
    if (!record) throw new BadRequestException('Quote not found');
    const recordHash = String(record.quoteTokenHash || '');
    const expectedHash = this.hashToken(token);
    const a = Buffer.from(recordHash, 'utf8');
    const b = Buffer.from(expectedHash, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new BadRequestException('Invalid quote token');
    if (
      String(record.companyId) !== String(payload.companyId) ||
      String(record.vehicleClass) !== String(payload.vehicleClass) ||
      Number(record.total) !== Number(payload.total) ||
      Number(record.subtotal) !== Number(payload.subtotal) ||
      Number(record.tax) !== Number(payload.tax)
    ) {
      throw new BadRequestException('Invalid quote token');
    }
    const recordExpiry = new Date(record.expiresAt).getTime();
    if (!Number.isFinite(recordExpiry) || recordExpiry <= now.getTime()) {
      throw new BadRequestException('Quote token expired');
    }
    if (record.usedAt) throw new ConflictException('Quote token has already been used');
    return this.toVerified(record, token);
  }

  async verifyQuote(token: string, options: VerifyQuoteOptions = {}): Promise<VerifiedDeliveryQuote> {
    return this.verifyQuoteToken(token, options);
  }

  /**
   * Atomically mark a verified quote used (one-booking binding). Concurrent
   * callers race on `usedAt: null`; exactly one wins, the rest get 409.
   */
  async consumeQuoteToken(token: string, options: ConsumeQuoteOptions = {}): Promise<VerifiedDeliveryQuote> {
    const now = options.now ?? new Date();
    const verified = await this.verifyQuoteToken(token, options);
    const update: Record<string, any> = { usedAt: now };
    if (options.bookingId) update.bookingId = String(options.bookingId);
    const result: any = await this.quotes.updateOne(
      { quoteId: verified.quoteId, usedAt: null, expiresAt: { $gt: now } },
      { $set: update },
      options.session ? { session: options.session } : undefined,
    );
    const modified = Number(result?.modifiedCount ?? result?.nModified ?? 0);
    if (modified !== 1) {
      throw new ConflictException('Quote token has already been used or expired');
    }
    return { ...verified, usedAt: now.toISOString() };
  }

  async consumeQuote(token: string, options: ConsumeQuoteOptions = {}): Promise<VerifiedDeliveryQuote> {
    return this.consumeQuoteToken(token, options);
  }
}
