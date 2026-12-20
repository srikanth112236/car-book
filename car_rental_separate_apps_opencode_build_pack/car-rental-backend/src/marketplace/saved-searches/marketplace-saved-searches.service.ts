import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { Customer, CustomerDocument } from '../../crm/schemas/customer.schema';
import { EventsService } from '../../events/events.service';
import { assetClassLabel } from '../../catalog/taxonomy';
import { MarketplaceCatalogService } from '../catalog/marketplace-catalog.service';
import { MARKETPLACE_EVENTS, publishMarketplaceEvent } from '../marketplace-events';
import {
  MarketplaceSavedSearch,
  MarketplaceSavedSearchDocument,
} from './schemas/marketplace-saved-search.schema';
import {
  MarketplaceSavedSearchAlert,
  MarketplaceSavedSearchAlertDocument,
} from './schemas/marketplace-saved-search-alert.schema';
import type { CreateSavedSearchDto, UpdateSavedSearchDto } from '../dto/saved-search.dto';

const MAX_SAVED_SEARCHES = 25;
const FILTER_KEYS = [
  'q',
  'city',
  'origin',
  'destination',
  'passengers',
  'assetClass',
  'from',
  'to',
  'minPrice',
  'maxPrice',
  'sellerType',
  'duration',
  'sort',
  'withDriver',
  'seats',
  'fuel',
  'transmission',
  'oneWay',
  'instantBook',
  // Local delivery <=40 km search contract (Chunk 1.2, saved-search round-trip).
  'mode',
  'lat',
  'lng',
  'radiusKm',
  'weightKg',
  'volumeCbm',
  'pickupPincode',
  'dropPincode',
  'itemType',
  'sameDay',
  'loadingHelp',
  'declaredValue',
  // Price display basis (Chunk 1.5): per-unit label + all-in estimate toggle.
  'priceUnit',
  'allIn',
  // Trust/readiness filters (Chunk 1.7).
  'rcVerified',
  'zeroDeposit',
  'freeCancellation',
  'liveGps',
] as const;

/**
 * Saved marketplace searches + new-listing alerts (Phase 7).
 *
 * Customers save the current public search filters; when a listing transitions
 * live (moderation approval or resume), every active saved search is checked
 * with the same public catalog filter used by search results. Each match emits
 * one `marketplace.search.matched` event per (saved search, listing), which the
 * notification subscriber fans out as an in-app (and, if configured, email)
 * alert to the customer.
 */
@Injectable()
export class MarketplaceSavedSearchesService {
  constructor(
    @InjectModel(MarketplaceSavedSearch.name) private readonly searches: Model<MarketplaceSavedSearchDocument>,
    @InjectModel(MarketplaceSavedSearchAlert.name) private readonly alerts: Model<MarketplaceSavedSearchAlertDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    private readonly catalog: MarketplaceCatalogService,
    @Optional() private readonly events?: EventsService,
  ) {}

  // ---- portal CRUD ---------------------------------------------------------

  async list(payload: any) {
    const customer = await this.resolvePortalCustomer(payload);
    if (!customer) return [];
    const rows: any[] = await this.searches
      .find({ companyId: String(payload.companyId), customerId: String(customer._id) })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return Promise.all(rows.map(async (row) => this.view(row, await this.matchCount(row.filters))));
  }

  async create(payload: any, dto: CreateSavedSearchDto) {
    const customer = await this.requireCustomer(payload);
    const companyId = String(payload.companyId);
    const customerId = String(customer._id);
    const filters = this.sanitizeFilters(dto?.filters);
    const query = this.cleanQuery(dto?.query, filters);
    const name = this.cleanName(dto?.name) || this.deriveName(filters);
    const alertsEnabled = dto?.alertsEnabled !== false;

    const existing: any = await this.searches.findOne({ companyId, customerId, query }).lean();
    if (existing) {
      await this.searches
        .updateOne({ _id: existing._id }, { $set: { name, filters, alertsEnabled } })
        .catch(() => null);
      return this.view({ ...existing, name, filters, alertsEnabled }, await this.matchCount(filters));
    }

    const count = await this.searches.countDocuments({ companyId, customerId });
    if (count >= MAX_SAVED_SEARCHES) {
      throw new BadRequestException(`You can save up to ${MAX_SAVED_SEARCHES} searches`);
    }
    const row: any = await this.searches.create({
      companyId,
      customerId,
      userId: String(payload?.sub || ''),
      name,
      filters,
      query,
      alertsEnabled,
    });
    const plain = typeof row?.toObject === 'function' ? row.toObject() : row;
    return this.view(plain, await this.matchCount(filters));
  }

  async update(payload: any, id: string, dto: UpdateSavedSearchDto) {
    const customer = await this.requireCustomer(payload);
    const companyId = String(payload.companyId);
    const customerId = String(customer._id);
    if (!isValidObjectId(String(id))) throw new NotFoundException('Saved search not found');
    const row: any = await this.searches.findOne({ _id: id, companyId, customerId }).lean();
    if (!row) throw new NotFoundException('Saved search not found');

    const patch: Record<string, any> = {};
    if (dto?.name !== undefined) {
      const name = this.cleanName(dto.name);
      if (!name) throw new BadRequestException('Search name cannot be empty');
      patch.name = name;
    }
    if (dto?.alertsEnabled !== undefined) patch.alertsEnabled = Boolean(dto.alertsEnabled);
    if (dto?.filters !== undefined) {
      patch.filters = this.sanitizeFilters(dto.filters);
      patch.query = this.cleanQuery(dto.query, patch.filters);
    } else if (dto?.query !== undefined) {
      patch.query = this.cleanQuery(dto.query, row.filters || {});
    }
    if (Object.keys(patch).length > 0) {
      await this.searches.updateOne({ _id: row._id }, { $set: patch });
    }
    const next = { ...row, ...patch };
    return this.view(next, await this.matchCount(next.filters));
  }

  async remove(payload: any, id: string) {
    const customer = await this.requireCustomer(payload);
    if (!isValidObjectId(String(id))) throw new NotFoundException('Saved search not found');
    const res: any = await this.searches.deleteOne({
      _id: id,
      companyId: String(payload.companyId),
      customerId: String(customer._id),
    });
    if (!res?.deletedCount) throw new NotFoundException('Saved search not found');
    await this.alerts.deleteMany({ searchId: String(id) }).catch(() => null);
    return { success: true };
  }

  // ---- new-listing alert engine -------------------------------------------

  /**
   * Evaluate every alerts-enabled saved search against a listing that just
   * went live. Called by MarketplaceListingsService after moderation approval
   * or resume; safe to call repeatedly (dedupe alert records by search+listing).
   */
  async notifyForLiveListing(listing: any): Promise<{ alerted: number }> {
    if (!listing || String(listing.status) !== 'live') return { alerted: 0 };
    const listingDocId = String(listing._id || '');
    if (!listingDocId) return { alerted: 0 };
    const searches: any[] = await this.searches
      .find({ alertsEnabled: true })
      .sort({ createdAt: 1 })
      .limit(500)
      .lean();
    let alerted = 0;
    for (const search of searches) {
      // Local delivery mode has no delivery supply/matching until Track 2;
      // never fire vehicle-listing alerts for a saved delivery search.
      if (search.filters?.mode === 'delivery') continue;
      let matches = false;
      try {
        matches = await this.catalog.doesListingMatch(listingDocId, search.filters || {});
      } catch {
        matches = false;
      }
      if (!matches) continue;
      const searchId = String(search._id);
      const existing: any = await this.alerts
        .findOne({ searchId, listingId: listingDocId })
        .lean()
        .catch(() => null);
      if (existing) continue;
      const now = new Date();
      try {
        await this.alerts.create({
          searchId,
          companyId: String(search.companyId),
          customerId: String(search.customerId),
          listingId: listingDocId,
          listingCode: listing.listingId,
          listingTitle: listing.title,
          alertedAt: now,
        });
      } catch (err: any) {
        if (err?.code === 11000) continue;
        continue;
      }
      await this.searches
        .updateOne({ _id: search._id }, { $set: { lastAlertedAt: now } })
        .catch(() => null);
      const city = listing.location?.city ? ` in ${listing.location.city}` : '';
      const summary = `New match for "${search.name}": ${listing.title || 'A new listing'} is now available${city}.`;
      publishMarketplaceEvent(this.events, MARKETPLACE_EVENTS.searchMatched, String(search.companyId), {
        customerId: String(search.customerId),
        searchId,
        searchName: search.name,
        listingId: listingDocId,
        listingCode: listing.listingId,
        listingTitle: listing.title,
        city: listing.location?.city,
        summary,
        customerDeepLink: '/customer/marketplace/saved-searches',
      });
      alerted += 1;
    }
    return { alerted };
  }

  // ---- helpers -------------------------------------------------------------

  private async resolvePortalCustomer(payload: any): Promise<any | null> {
    const companyId = String(payload?.companyId || '');
    if (!companyId) return null;
    const base: any[] = [];
    if (payload.customerId) base.push({ _id: String(payload.customerId) });
    if (payload.sub) base.push({ userId: String(payload.sub) });
    if (payload.email) base.push({ email: String(payload.email).toLowerCase() });
    const digits = String(payload.phone || '').replace(/\D/g, '').slice(-10);
    if (digits) base.push({ phone: new RegExp(digits, 'i') });
    if (!base.length) return null;
    return this.customers.findOne({ companyId, $or: base }).lean().catch(() => null);
  }

  private async requireCustomer(payload: any): Promise<any> {
    const customer = await this.resolvePortalCustomer(payload);
    if (!customer) throw new NotFoundException('Customer profile not found');
    return customer;
  }

  private async matchCount(filters: Record<string, any> | undefined): Promise<number> {
    try {
      return await this.catalog.countMatches(filters || {});
    } catch {
      return 0;
    }
  }

  private view(row: any, matchCount: number) {
    return {
      _id: String(row._id),
      name: String(row.name || 'Saved search'),
      filters: row.filters || {},
      query: String(row.query || ''),
      alertsEnabled: row.alertsEnabled !== false,
      lastAlertedAt: row.lastAlertedAt ?? null,
      createdAt: row.createdAt ?? null,
      updatedAt: row.updatedAt ?? null,
      matchCount,
    };
  }

  private cleanName(raw: any): string {
    return String(raw ?? '').trim().slice(0, 80);
  }

  private sanitizeFilters(raw: any): Record<string, any> {
    const out: Record<string, any> = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const key of FILTER_KEYS) {
      const value = raw[key];
      if (value === undefined || value === null || value === '') continue;
      if (typeof value === 'boolean') {
        out[key] = value;
      } else if (typeof value === 'number') {
        if (Number.isFinite(value)) out[key] = value;
      } else if (typeof value === 'string') {
        const text = value.trim();
        if (text) out[key] = text.slice(0, 120);
      }
    }
    return out;
  }

  private cleanQuery(raw: any, filters: Record<string, any>): string {
    if (raw !== undefined && raw !== null && String(raw).trim() !== '') {
      const input = String(raw).trim();
      const prefixed = input.startsWith('?') ? input : `?${input}`;
      if (prefixed.length > 2000 || /[\s<>"']/.test(prefixed)) {
        throw new BadRequestException('Invalid search query');
      }
      return prefixed;
    }
    const params = new URLSearchParams();
    for (const key of FILTER_KEYS) {
      const value = filters[key];
      if (value === undefined || value === null || value === '') continue;
      if (typeof value === 'boolean') params.set(key, value ? 'true' : 'false');
      else params.set(key, String(value));
    }
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }

  private deriveName(filters: Record<string, any>): string {
    if (filters.mode === 'delivery') {
      const parts = ['Local delivery'];
      if (filters.pickupPincode || filters.dropPincode) {
        parts.push(`${filters.pickupPincode || 'pickup'} → ${filters.dropPincode || 'drop'}`);
      }
      if (filters.radiusKm) parts.push(`≤${filters.radiusKm} km`);
      if (filters.weightKg) parts.push(`${filters.weightKg} kg`);
      if (filters.itemType) parts.push(String(filters.itemType).replace(/_/g, ' '));
      return parts.join(' ').slice(0, 80);
    }
    const parts: string[] = [];
    if (filters.q) parts.push(`“${String(filters.q).slice(0, 40)}”`);
    if (filters.assetClass) parts.push(assetClassLabel(String(filters.assetClass)));
    if (filters.city) parts.push(`in ${filters.city}`);
    else if (filters.origin && filters.destination) parts.push(`${filters.origin} → ${filters.destination}`);
    else if (filters.origin) parts.push(`from ${filters.origin}`);
    if (filters.oneWay === '1' || filters.oneWay === true) parts.push('one-way');
    if (filters.instantBook === '1' || filters.instantBook === true) parts.push('instant book');
    if (filters.withDriver === true) parts.push('with driver');
    if (filters.withDriver === false) parts.push('self-drive');
    if (typeof filters.minPrice === 'number' || typeof filters.maxPrice === 'number') {
      parts.push(`₹${filters.minPrice ?? 0}–${filters.maxPrice ?? '∞'}/day`);
    }
    const label = parts.join(' ').trim() || 'All live vehicles';
    return label.slice(0, 80);
  }
}
