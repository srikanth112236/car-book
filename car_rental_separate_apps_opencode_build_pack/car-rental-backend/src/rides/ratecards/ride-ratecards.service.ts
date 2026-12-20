import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { RideRateCardQueryDto, RideRateCardUpsertDto } from '../contracts/admin-ride.dto';
import { isValidObjectIdLike } from '../../delivery/admin/zone-geometry';
import { normalizeRideZoneTier } from '../zones/ride-zone.rules';
import { RideRateCard, RideRateCardDocument } from './schemas/ride-rate-card.schema';
import {
  isRateCardEffectiveAt,
  normalizeRateCardEffectiveWindow,
  normalizeRateCardScope,
  normalizeRateCardVehicleClass,
  normalizeRideRateCardPricing,
  rateCardWindowsOverlap,
} from './ride-ratecard.rules';

const IMMUTABLE_VERSION_FIELDS = [
  'rateCardId',
  'zoneId',
  'cityTier',
  'vehicleClass',
  'baseFarePaise',
  'includedKm',
  'perKmPaise',
  'perMinPaise',
  'minFarePaise',
  'nightWindow',
  'nightMultiplierBps',
  'waitingFreeMinutes',
  'waitingPerMinPaise',
  'freePickupKm',
  'pickupPerKmPaise',
  'platformFeePaise',
  'taxPct',
  'currency',
] as const;

/**
 * Local Rides versioned rate cards service (Phase 1.2).
 * - A rateCardId groups immutable pricing versions.
 * - POST without rateCardId creates version 1; POST with rateCardId creates
 *   version N+1 inheriting omitted fields from the latest version.
 * - PATCH only updates lifecycle fields (effectiveFrom/effectiveTo/active) of
 *   an existing version; price/scope/class changes are rejected.
 * - Active cards for the same (companyId, scope, vehicleClass) may not have
 *   overlapping effective windows.
 */
@Injectable()
export class RideRateCardsService {
  constructor(
    @InjectModel(RideRateCard.name) private readonly cards: Model<RideRateCardDocument>,
    private readonly audit: AuditLogService,
  ) {}

  private companyId(user: AuthUser): string {
    const id = String(user?.companyId || '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  private newId(): string {
    return `rc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  private parseVersion(raw: unknown): number | undefined {
    if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
    const version = Number(raw);
    if (!Number.isInteger(version) || version < 1) {
      throw new BadRequestException('version must be a positive integer');
    }
    return version;
  }

  private rateCardDto(doc: any) {
    const src = typeof doc?.toObject === 'function' ? doc.toObject() : doc;
    return {
      rateCardId: src.rateCardId,
      version: Number(src.version),
      ...(src.zoneId ? { zoneId: src.zoneId } : {}),
      ...(src.cityTier ? { cityTier: src.cityTier } : {}),
      vehicleClass: src.vehicleClass,
      currency: src.currency ?? 'INR',
      ...(src.effectiveFrom ? { effectiveFrom: new Date(src.effectiveFrom).toISOString() } : {}),
      ...(src.effectiveTo ? { effectiveTo: new Date(src.effectiveTo).toISOString() } : {}),
      baseFarePaise: Number(src.baseFarePaise),
      includedKm: Number(src.includedKm ?? 0),
      perKmPaise: Number(src.perKmPaise),
      perMinPaise: Number(src.perMinPaise ?? 0),
      minFarePaise: Number(src.minFarePaise),
      nightWindow: src.nightWindow ?? { start: '22:00', end: '05:00' },
      nightMultiplierBps: Number(src.nightMultiplierBps ?? 10000),
      waitingFreeMinutes: Number(src.waitingFreeMinutes ?? 5),
      waitingPerMinPaise: Number(src.waitingPerMinPaise ?? 0),
      freePickupKm: Number(src.freePickupKm ?? 2),
      pickupPerKmPaise: Number(src.pickupPerKmPaise ?? 0),
      platformFeePaise: Number(src.platformFeePaise ?? 300),
      taxPct: Number(src.taxPct ?? 0),
      active: Boolean(src.active),
    };
  }

  private auditSummary(dto: any) {
    return {
      rateCardId: dto.rateCardId,
      version: dto.version,
      zoneId: dto.zoneId,
      cityTier: dto.cityTier,
      vehicleClass: dto.vehicleClass,
      baseFarePaise: dto.baseFarePaise,
      perKmPaise: dto.perKmPaise,
      minFarePaise: dto.minFarePaise,
      active: dto.active,
    };
  }

  private scopeFilter(scope: { zoneId?: string; cityTier?: string }): Record<string, any> {
    return scope.zoneId ? { zoneId: scope.zoneId } : { cityTier: scope.cityTier };
  }

  private async latestCard(companyId: string, rateCardId: string): Promise<any | null> {
    const rows: any[] = await this.cards
      .find({ companyId, rateCardId })
      .sort({ version: -1 })
      .limit(1)
      .lean();
    return rows?.[0] ?? null;
  }

  private async findCard(companyId: string, id: string, version?: number): Promise<any | null> {
    const ref = String(id || '').trim();
    const filter: Record<string, any> = { companyId };
    if (version !== undefined) {
      filter.rateCardId = ref;
      filter.version = version;
    } else {
      const or: Record<string, any>[] = [{ rateCardId: ref }];
      if (isValidObjectIdLike(ref)) or.push({ _id: ref });
      filter.$or = or;
    }
    const rows: any[] = await this.cards.find(filter).sort({ version: -1 }).limit(1).lean();
    return rows?.[0] ?? null;
  }

  private async findCardDoc(companyId: string, id: string, version?: number): Promise<any | null> {
    const ref = String(id || '').trim();
    const filter: Record<string, any> = { companyId };
    if (version !== undefined) {
      filter.rateCardId = ref;
      filter.version = version;
    } else {
      const or: Record<string, any>[] = [{ rateCardId: ref }];
      if (isValidObjectIdLike(ref)) or.push({ _id: ref });
      filter.$or = or;
    }
    const rows: any[] = await this.cards.find(filter).sort({ version: -1 }).limit(1);
    return rows?.[0] ?? null;
  }

  private async assertNoActiveWindowOverlap(
    companyId: string,
    candidate: {
      rateCardId?: string;
      version?: number;
      zoneId?: string;
      cityTier?: string;
      vehicleClass: string;
      active: boolean;
      effectiveFrom?: Date;
      effectiveTo?: Date;
    },
    exclude?: { rateCardId?: string; version?: number },
  ): Promise<void> {
    if (!candidate.active) return;
    const rows: any[] = await this.cards
      .find({
        companyId,
        vehicleClass: candidate.vehicleClass,
        active: true,
        ...this.scopeFilter({ zoneId: candidate.zoneId, cityTier: candidate.cityTier }),
      })
      .select('rateCardId version effectiveFrom effectiveTo')
      .lean();
    for (const row of rows ?? []) {
      if (
        exclude &&
        String(row.rateCardId) === String(exclude.rateCardId) &&
        Number(row.version) === Number(exclude.version)
      ) {
        continue;
      }
      const rowWindow = normalizeRateCardEffectiveWindow({
        effectiveFrom: row.effectiveFrom,
        effectiveTo: row.effectiveTo,
      });
      if (rateCardWindowsOverlap(candidate, rowWindow)) {
        throw new BadRequestException(
          `Rate card active window overlaps ${row.rateCardId} v${row.version}`,
        );
      }
    }
  }

  async listRateCards(user: AuthUser, query: RideRateCardQueryDto = {}) {
    const companyId = this.companyId(user);
    const filter: Record<string, any> = { companyId };
    if (query.zoneId !== undefined && String(query.zoneId).trim() !== '') {
      filter.zoneId = String(query.zoneId).trim();
    }
    if (query.cityTier !== undefined && String(query.cityTier).trim() !== '') {
      filter.cityTier = normalizeRideZoneTier(query.cityTier);
    }
    if (query.vehicleClass !== undefined && String(query.vehicleClass).trim() !== '') {
      filter.vehicleClass = normalizeRateCardVehicleClass(query.vehicleClass);
    }
    if (query.rateCardId !== undefined && String(query.rateCardId).trim() !== '') {
      filter.rateCardId = String(query.rateCardId).trim();
    }
    if (query.active !== undefined && String(query.active).trim() !== '') {
      const status = String(query.active).trim().toLowerCase();
      if (['active', 'true', '1'].includes(status)) filter.active = true;
      else if (['inactive', 'false', '0'].includes(status)) filter.active = false;
      else throw new BadRequestException('active filter must be active|inactive|true|false|1|0');
    }
    const rows: any[] = await this.cards.find(filter).sort({ rateCardId: 1, version: -1 }).limit(1000).lean();
    return (rows ?? []).map((row) => this.rateCardDto(row));
  }

  async getRateCard(user: AuthUser, id: string, versionRaw?: unknown) {
    const companyId = this.companyId(user);
    const version = this.parseVersion(versionRaw);
    const doc = await this.findCard(companyId, id, version);
    if (!doc) throw new NotFoundException('Rate card not found');
    return this.rateCardDto(doc);
  }

  async createRateCard(user: AuthUser, dto: RideRateCardUpsertDto) {
    const companyId = this.companyId(user);
    const requestedCardId = dto.rateCardId !== undefined && dto.rateCardId !== null ? String(dto.rateCardId).trim() : '';

    let rateCardId: string;
    let version: number;
    let scope: { zoneId?: string; cityTier?: string };
    let vehicleClass: string;
    let base: any = null;

    if (requestedCardId) {
      base = await this.latestCard(companyId, requestedCardId);
      if (!base) throw new NotFoundException('Rate card not found');
      if (dto.zoneId !== undefined && String(dto.zoneId).trim() !== String(base.zoneId ?? '')) {
        throw new BadRequestException('zoneId cannot change between rate card versions');
      }
      if (dto.cityTier !== undefined) {
        if (!base.cityTier || normalizeRideZoneTier(dto.cityTier) !== base.cityTier) {
          throw new BadRequestException('cityTier cannot change between rate card versions');
        }
      }
      if (dto.vehicleClass !== undefined && normalizeRateCardVehicleClass(dto.vehicleClass) !== base.vehicleClass) {
        throw new BadRequestException('vehicleClass cannot change between rate card versions');
      }
      rateCardId = base.rateCardId;
      version = Number(base.version) + 1;
      scope = base.zoneId ? { zoneId: base.zoneId } : { cityTier: base.cityTier };
      vehicleClass = base.vehicleClass;
    } else {
      scope = normalizeRateCardScope({ zoneId: dto.zoneId, cityTier: dto.cityTier });
      vehicleClass = normalizeRateCardVehicleClass(dto.vehicleClass);
      rateCardId = this.newId();
      version = 1;
    }

    const pricing = normalizeRideRateCardPricing(dto, base);
    const window = normalizeRateCardEffectiveWindow({
      effectiveFrom: dto.effectiveFrom,
      effectiveTo: dto.effectiveTo,
    });
    const active = dto.active !== false;

    await this.assertNoActiveWindowOverlap(companyId, {
      rateCardId,
      version,
      ...scope,
      vehicleClass,
      active,
      ...window,
    });

    const doc: any = await this.cards.create({
      rateCardId,
      version,
      companyId,
      currency: 'INR',
      ...scope,
      vehicleClass,
      ...window,
      ...pricing,
      active,
      createdBy: user.sub,
    });
    const out = this.rateCardDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'rides.ratecard.create',
      entity: 'rides.rateCard',
      entityId: `${out.rateCardId}:v${out.version}`,
      after: this.auditSummary(out),
    });
    return out;
  }

  async updateRateCard(user: AuthUser, id: string, dto: RideRateCardUpsertDto, versionRaw?: unknown) {
    const companyId = this.companyId(user);
    const version = this.parseVersion(versionRaw);
    const doc: any = await this.findCardDoc(companyId, id, version);
    if (!doc) throw new NotFoundException('Rate card not found');
    const before = this.rateCardDto(doc);

    for (const field of IMMUTABLE_VERSION_FIELDS) {
      if ((dto as any)[field] !== undefined) {
        throw new BadRequestException(
          `${field} cannot be changed on an existing rate card version; create a new version via POST /api/v1/admin/rides/rate-cards with rateCardId`,
        );
      }
    }

    if (dto.effectiveFrom !== undefined || dto.effectiveTo !== undefined) {
      const window = normalizeRateCardEffectiveWindow({
        effectiveFrom: dto.effectiveFrom !== undefined ? dto.effectiveFrom : doc.effectiveFrom,
        effectiveTo: dto.effectiveTo !== undefined ? dto.effectiveTo : doc.effectiveTo,
      });
      doc.effectiveFrom = window.effectiveFrom;
      doc.effectiveTo = window.effectiveTo;
    }
    if (dto.active !== undefined) doc.active = Boolean(dto.active);

    if (doc.active) {
      await this.assertNoActiveWindowOverlap(
        companyId,
        {
          rateCardId: doc.rateCardId,
          version: doc.version,
          zoneId: doc.zoneId,
          cityTier: doc.cityTier,
          vehicleClass: doc.vehicleClass,
          active: true,
          effectiveFrom: doc.effectiveFrom,
          effectiveTo: doc.effectiveTo,
        },
        { rateCardId: doc.rateCardId, version: doc.version },
      );
    }

    doc.updatedBy = user.sub;
    await doc.save();
    const out = this.rateCardDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'rides.ratecard.update',
      entity: 'rides.rateCard',
      entityId: `${out.rateCardId}:v${out.version}`,
      before: this.auditSummary(before),
      after: this.auditSummary(out),
    });
    return out;
  }

  /** True when the rate card is active and effective at `at` (used by quote resolution tests/tools). */
  isEffective(card: any, at: Date = new Date()): boolean {
    return isRateCardEffectiveAt(card, at);
  }
}
