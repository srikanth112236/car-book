import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { BranchConfig, BranchConfigDocument } from './schemas/branch-config.schema';
import { Branch, BranchDocument } from './schemas/branch.schema';
import { CompanySettings, CompanySettingsDocument } from './schemas/company-settings.schema';
import { AuditLogService } from '../common/audit/audit-log.service';
import { DEFAULT_CURRENCY, DEFAULT_LOCALE, normalizeCurrency, normalizeLocale } from './locale.constants';
import { invalidateLocaleCache } from './locale-cache';
import { invalidateTenantCache } from '../common/security/tenant-cache';

const ALLOWED_FIELDS = [
  'legalName',
  'gstin',
  'stateCode',
  'taxRate',
  'gstEnabled',
  'taxInclusive',
  'timezone',
  'openTime',
  'closeTime',
  'weeklyOff',
  'turnaroundMinutes',
  'allowedAssetClasses',
  'enforceCarCompliance',
  'enforceNonCarCompliance',
  'complianceOverrideReason',
  'noShowPenaltyPercent',
  'noShowFeeINR',
  'overbookingCap',
  'invoicePrefix',
  'currency',
  'locale',
  'defaultRateCardIds',
  'featureOverrides',
] as const;

const ASSET_CLASSES = [
  'car', 'bike', 'threeWheeler', 'tempo', 'bus', 'truck', 'trailer', 'jcb', 'crane', 'equipment',
];

@Injectable()
export class BranchConfigService {
  private cache = new Map<string, { at: number; value: any }>();
  private readonly ttlMs = 30_000;

  constructor(
    @InjectModel(BranchConfig.name) private configs: Model<BranchConfigDocument>,
    @InjectModel(Branch.name) private branches: Model<BranchDocument>,
    @InjectModel(CompanySettings.name) private settings: Model<CompanySettingsDocument>,
    private auditLog: AuditLogService,
  ) {}

  private key(companyId: string, branchId: string) {
    return `${companyId}:${branchId}`;
  }

  invalidate(companyId: string, branchId?: string) {
    invalidateLocaleCache();
    if (branchId) {
      this.cache.delete(this.key(companyId, branchId));
      return;
    }
    for (const key of this.cache.keys()) {
      if (key.startsWith(`${companyId}:`)) this.cache.delete(key);
    }
  }

  private async load(companyId: string, branchId: string) {
    const [branch, company, current]: any[] = await Promise.all([
      this.branches.findOne({ _id: branchId, companyId, status: { $ne: 'deleted' } }).lean(),
      this.settings.findOne({ companyId }).lean(),
      this.configs.findOne({ companyId, branchId }).lean(),
    ]);
    if (!branch) throw new NotFoundException('Branch not found');

    // Build ancestor chain root → leaf. A child inherits from its parent branch.
    const chain: any[] = [];
    let cursor: any = branch;
    const seen = new Set<string>();
    for (let depth = 0; depth < 20 && cursor; depth += 1) {
      const id = String(cursor._id);
      if (seen.has(id)) break;
      seen.add(id);
      const cfg = await this.configs.findOne({ companyId, branchId: id }).lean();
      chain.unshift({ branchId: id, branch: cursor, config: cfg });
      cursor = cursor.parentBranchId
        ? await this.branches.findOne({ _id: cursor.parentBranchId, companyId, status: { $ne: 'deleted' } }).lean()
        : null;
    }

    const companyTax = Number(company?.taxRate);
    const defaults: Record<string, any> = {
      legalName: company?.companyName ?? undefined,
      gstin: company?.gstin || company?.taxId || undefined,
      stateCode: company?.stateCode ?? undefined,
      taxRate: Number.isFinite(companyTax) && companyTax > 0 ? companyTax : 18,
      gstEnabled: company?.gstEnabled ?? true,
      taxInclusive: false,
      timezone: branch.timezone || company?.timezone || 'Asia/Kolkata',
      openTime: '00:00',
      closeTime: '23:59',
      weeklyOff: [],
      turnaroundMinutes: Number(company?.bookingRules?.turnaroundMinutes ?? 0),
      allowedAssetClasses: [],
      enforceCarCompliance:
        company?.bookingRules?.enforceCarCompliance ??
        (process.env.FLEET_ENFORCE_COMPLIANCE === undefined
          ? true
          : String(process.env.FLEET_ENFORCE_COMPLIANCE).toLowerCase() === 'true'),
      enforceNonCarCompliance: company?.bookingRules?.enforceNonCarCompliance ?? true,
      complianceOverrideReason: undefined,
      invoicePrefix: branch.invoicePrefix || branch.code || 'INV',
      currency: company?.currency || DEFAULT_CURRENCY,
      locale: company?.locale || DEFAULT_LOCALE,
      defaultRateCardIds: {},
    };

    const sources: Record<string, string> = {};
    const effective: Record<string, any> = { ...defaults };
    for (const key of Object.keys(defaults)) {
      sources[key] = key === 'taxRate' && !(Number.isFinite(companyTax) && companyTax > 0) ? 'default' : 'workspace';
    }

    for (const link of chain) {
      const cfg = link.config;
      if (!cfg) continue;
      for (const field of ALLOWED_FIELDS) {
        const value = cfg[field];
        if (value === undefined || value === null) continue;
        if (field === 'defaultRateCardIds') {
          effective[field] = { ...(effective[field] ?? {}), ...(value as any) };
        } else {
          effective[field] = value;
        }
        sources[field] = `branch:${link.branchId}`;
      }
    }

    const value = {
      companyId,
      branchId,
      branch: {
        _id: String(branch._id),
        name: branch.name,
        code: branch.code,
        parentBranchId: branch.parentBranchId,
        timezone: branch.timezone,
      },
      config: current ?? {},
      effective,
      sources,
      inheritedFrom: chain.map((link) => ({
        branchId: link.branchId,
        branchName: link.branch.name,
        hasOverrides: Boolean(link.config),
      })),
    };
    return value;
  }

  async resolve(companyId: string, branchId?: string) {
    if (!branchId) {
      const branch: any = await this.branches
        .findOne({ companyId, status: { $ne: 'deleted' } }, null, { sort: { isDefault: -1, createdAt: 1 } })
        .lean();
      if (!branch) throw new NotFoundException('No branch configured for this workspace');
      branchId = String(branch._id);
    }
    const cacheKey = this.key(companyId, branchId);
    const hit = this.cache.get(cacheKey);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.value;
    const value = await this.load(companyId, branchId);
    this.cache.set(cacheKey, { at: Date.now(), value });
    return value;
  }

  async getAdmin(companyId: string, branchId: string) {
    return this.resolve(companyId, branchId);
  }

  private normalizePatch(patch: Record<string, any>) {
    const set: Record<string, any> = {};
    const unset: Record<string, any> = {};

    for (const key of ALLOWED_FIELDS) {
      if (!(key in patch)) continue;
      const raw = patch[key];
      if (raw === undefined) continue;
      if (raw === null || raw === '') {
        unset[key] = 1;
        continue;
      }
      switch (key) {
        case 'taxRate': {
          const n = Number(raw);
          if (!Number.isFinite(n) || n < 0 || n > 28) throw new BadRequestException('taxRate must be 0–28');
          set[key] = n;
          break;
        }
        case 'turnaroundMinutes': {
          const n = Number(raw);
          if (!Number.isFinite(n) || n < 0 || n > 240) {
            throw new BadRequestException('turnaroundMinutes must be 0–240');
          }
          set[key] = n;
          break;
        }
        case 'gstin': {
          const value = String(raw).trim().toUpperCase();
          if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value)) {
            throw new BadRequestException('gstin must be a valid 15-character GSTIN');
          }
          set[key] = value;
          break;
        }
        case 'stateCode': {
          const value = String(raw).trim();
          if (!/^[0-9]{2}$/.test(value)) throw new BadRequestException('stateCode must be 2 digits');
          set[key] = value;
          break;
        }
        case 'timezone': {
          const value = String(raw).trim();
          if (!/^[A-Za-z_]+\/[A-Za-z_]+$/.test(value)) {
            throw new BadRequestException('timezone must be an IANA timezone such as Asia/Kolkata');
          }
          set[key] = value;
          break;
        }
        case 'openTime':
        case 'closeTime': {
          const value = String(raw).trim();
          if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
            throw new BadRequestException(`${key} must be HH:mm`);
          }
          set[key] = value;
          break;
        }
        case 'weeklyOff': {
          if (!Array.isArray(raw)) throw new BadRequestException('weeklyOff must be an array of weekdays 0–6');
          const values = [...new Set(raw.map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
          set[key] = values;
          break;
        }
        case 'allowedAssetClasses': {
          if (!Array.isArray(raw)) throw new BadRequestException('allowedAssetClasses must be an array');
          const values = [...new Set(raw.map(String))].filter((c) => ASSET_CLASSES.includes(c));
          set[key] = values;
          break;
        }
        case 'defaultRateCardIds': {
          if (typeof raw !== 'object' || Array.isArray(raw)) {
            throw new BadRequestException('defaultRateCardIds must be an object');
          }
          const values: Record<string, string> = {};
          for (const [cls, id] of Object.entries(raw)) {
            if (ASSET_CLASSES.includes(cls) && id) values[cls] = String(id);
          }
          set[key] = values;
          break;
        }
        case 'featureOverrides': {
          if (typeof raw !== 'object' || Array.isArray(raw)) {
            throw new BadRequestException('featureOverrides must be an object of boolean flags');
          }
          const values: Record<string, boolean> = {};
          for (const [flag, on] of Object.entries(raw)) {
            if (/^[A-Za-z][A-Za-z0-9_]{1,40}$/.test(flag) && typeof on === 'boolean') values[flag] = on;
          }
          set[key] = values;
          break;
        }
        case 'invoicePrefix': {
          const value = String(raw).trim().toUpperCase();
          if (!/^[A-Z0-9-]{1,20}$/.test(value)) {
            throw new BadRequestException('invoicePrefix must be 1–20 characters (A–Z, 0–9, -)');
          }
          set[key] = value;
          break;
        }
        case 'currency': {
          const value = normalizeCurrency(raw);
          if (!value) throw new BadRequestException('currency must be INR or USD');
          set[key] = value;
          break;
        }
        case 'locale': {
          const value = normalizeLocale(raw);
          if (!value) throw new BadRequestException('locale must be one of en-IN, en-US, en-GB, hi-IN');
          set[key] = value;
          break;
        }
        case 'gstEnabled':
        case 'taxInclusive':
        case 'enforceCarCompliance':
        case 'enforceNonCarCompliance':
          set[key] = Boolean(raw);
          break;
        default:
          set[key] = String(raw).trim();
      }
    }
    return { set, unset };
  }

  async update(companyId: string, branchId: string, patch: Record<string, any>, actorId?: string) {
    const branch: any = await this.branches.findOne({ _id: branchId, companyId, status: { $ne: 'deleted' } }).lean();
    if (!branch) throw new NotFoundException('Branch not found');
    const { set, unset } = this.normalizePatch(patch);

    if (set.invoicePrefix) {
      const duplicate = await this.configs.exists({
        companyId,
        branchId: { $ne: branchId },
        invoicePrefix: set.invoicePrefix,
      });
      if (duplicate) throw new BadRequestException('invoicePrefix is already used by another branch config');
    }

    const update: any = {};
    if (Object.keys(set).length) update.$set = set;
    if (Object.keys(unset).length) update.$unset = unset;
    if (Object.keys(update).length) {
      await this.configs.updateOne({ companyId, branchId }, update, { upsert: true });
    }
    this.invalidate(companyId);
    invalidateTenantCache(companyId);
    await this.auditLog.write({
      companyId,
      actorId,
      action: 'branch.config_updated',
      entity: 'branchConfig',
      entityId: branchId,
      after: { set, unset },
    });
    return this.resolve(companyId, branchId);
  }

  async copy(companyId: string, targetBranchId: string, sourceBranchId: string, actorId?: string) {
    if (String(targetBranchId) === String(sourceBranchId)) {
      throw new BadRequestException('Source and target branch must be different');
    }
    const source = await this.resolve(companyId, sourceBranchId);
    const target: any = await this.branches.findOne({ _id: targetBranchId, companyId, status: { $ne: 'deleted' } }).lean();
    if (!target) throw new NotFoundException('Target branch not found');

    // Copy effective values as explicit target overrides so the copied settings
    // are predictable even if the source itself inherited from a parent.
    const patch: Record<string, any> = {};
    for (const field of ALLOWED_FIELDS) {
      // Prefixes must stay unique per branch; copy everything except that.
      if (field === 'invoicePrefix') continue;
      const value = (source.effective as any)[field];
      if (value !== undefined && value !== null) patch[field] = value;
    }
    const result = await this.update(companyId, targetBranchId, patch, actorId);
    await this.auditLog.write({
      companyId,
      actorId,
      action: 'branch.config_copied',
      entity: 'branchConfig',
      entityId: targetBranchId,
      after: { sourceBranchId },
    });
    return result;
  }
}
