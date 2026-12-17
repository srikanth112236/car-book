import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import * as crypto from 'crypto';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Vehicle, VehicleDocument } from './schemas/vehicle.schema';
import { Driver, DriverDocument } from './schemas/driver.schema';
import { AssetClassRegistryService } from './asset-class-registry.service';
import { ComplianceTemplate, ComplianceTemplateDocument } from './schemas/compliance-template.schema';
import { ComplianceDocument, ComplianceDocumentDocument } from './schemas/compliance-document.schema';
import { ComplianceRenewalTask, ComplianceRenewalTaskDocument } from './schemas/compliance-renewal-task.schema';
import { DriverQualificationRule, DriverQualificationRuleDocument } from './schemas/driver-qualification-rule.schema';
import { ComplianceAuditPack, ComplianceAuditPackDocument } from './schemas/compliance-audit-pack.schema';
import { VehicleIncident, VehicleIncidentDocument } from './schemas/vehicle-incident.schema';
import { InsuranceClaim, InsuranceClaimDocument } from './schemas/insurance-claim.schema';
import { Upload, UploadDocument } from '../uploads/schemas/upload.schema';
import { AuditLogService } from '../common/audit/audit-log.service';
import { BranchConfigService } from '../settings/branch-config.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertResourceBranch } from '../common/utils/scope.util';

const DOC_TYPE_LABELS: Record<string, string> = {
  rc: 'Registration certificate',
  insurance: 'Insurance',
  puc: 'Pollution certificate',
  fitness: 'Fitness certificate',
  permit: 'Permit',
  permit_contract: 'Contract permit',
  permit_national: 'National permit',
  permit_road_move: 'Road-move permit',
  tax: 'Road tax',
  speed_governor: 'Speed governor',
  gps_device: 'GPS device',
  operator_cert: 'Operator certificate',
  rigger_cert: 'Rigger certificate',
  site_safety: 'Site safety certificate',
  license: 'Driving licence',
  badge: 'Driver badge',
  medical: 'Medical fitness',
  police_verification: 'Police verification',
  aadhaar: 'Aadhaar',
  training: 'Training certificate',
};

function docTypeKey(value: any): string {
  const raw = String(value || 'other').trim().toLowerCase();
  if (/registration|\brc\b/.test(raw)) return 'rc';
  if (/insurance/.test(raw)) return 'insurance';
  if (/pollution|\bpuc\b/.test(raw)) return 'puc';
  if (/fitness/.test(raw)) return 'fitness';
  if (/licen[cs]e/.test(raw)) return 'license';
  if (/badge/.test(raw)) return 'badge';
  if (/medical/.test(raw)) return 'medical';
  if (/police/.test(raw)) return 'police_verification';
  if (/aadhaar/.test(raw)) return 'aadhaar';
  if (/tax/.test(raw)) return 'tax';
  if (/speed.?governor/.test(raw)) return 'speed_governor';
  if (/gps/.test(raw)) return 'gps_device';
  if (/rigger/.test(raw)) return 'rigger_cert';
  if (/operator/.test(raw)) return 'operator_cert';
  if (/site.?safety/.test(raw)) return 'site_safety';
  if (/permit/.test(raw)) return `permit_${slug(raw.replace(/permit/gi, '') || 'other')}`;
  return slug(raw) || 'other';
}

function slug(value: any): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

function docTypeLabel(key: string): string {
  return DOC_TYPE_LABELS[key] || key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

const ALERT_DAYS = 30;

const PERMIT_MAP: Record<string, string[]> = {
  permit_contract: ['contract', 'contract_carriage', 'permit_contract'],
  permit_national: ['national', 'permit_national'],
  permit_state: ['state', 'permit_state'],
  permit_road_move: ['road_move', 'permit_road_move'],
};

@Injectable()
export class FleetComplianceService implements OnModuleInit {
  private ruleCache = new Map<string, any>();

  constructor(
    @InjectModel(Vehicle.name) private readonly vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private readonly drivers: Model<DriverDocument>,
    @InjectModel(ComplianceTemplate.name) private readonly templates: Model<ComplianceTemplateDocument>,
    @InjectModel(ComplianceDocument.name) private readonly documents: Model<ComplianceDocumentDocument>,
    @InjectModel(ComplianceRenewalTask.name) private readonly renewalTasks: Model<ComplianceRenewalTaskDocument>,
    @InjectModel(DriverQualificationRule.name) private readonly qualificationRules: Model<DriverQualificationRuleDocument>,
    @InjectModel(ComplianceAuditPack.name) private readonly auditPacks: Model<ComplianceAuditPackDocument>,
    @InjectModel(VehicleIncident.name) private readonly incidents: Model<VehicleIncidentDocument>,
    @InjectModel(InsuranceClaim.name) private readonly claims: Model<InsuranceClaimDocument>,
    @InjectModel(Upload.name) private readonly uploads: Model<UploadDocument>,
    private readonly registry: AssetClassRegistryService,
    private readonly branchConfig: BranchConfigService,
    private readonly auditLog: AuditLogService,
  ) {}

  private hasPermission(user: AuthUser, permission: string) {
    return (
      user.isTenantAdmin === true ||
      (user.permissions || []).includes('*') ||
      (user.permissions || []).includes(permission)
    );
  }

  private canWriteAsset(user: AuthUser, assetType: 'vehicle' | 'driver') {
    return this.hasPermission(
      user,
      assetType === 'driver' ? 'drivers.manage' : 'vehicles.manage',
    );
  }

  private assertCanWriteAsset(user: AuthUser, assetType: 'vehicle' | 'driver') {
    if (!this.canWriteAsset(user, assetType)) {
      throw new ForbiddenException(
        assetType === 'driver'
          ? 'You do not have permission to change driver documents.'
          : 'You do not have permission to change vehicle documents.',
      );
    }
  }

  async onModuleInit() {
    await this.refreshQualificationRules().catch(() => null);
  }

  private ruleKey(companyId: string, branchId: string | undefined, assetClass: string) {
    return `${companyId}:${branchId || '*'}:${assetClass}`;
  }

  async refreshQualificationRules() {
    const rules: any[] = await this.qualificationRules.find({ active: true }).lean();
    const next = new Map<string, any>();
    for (const rule of rules) {
      next.set(this.ruleKey(String(rule.companyId), rule.branchId ? String(rule.branchId) : undefined, String(rule.assetClass)), rule);
    }
    this.ruleCache = next;
    return { loaded: rules.length };
  }

  private ruleFor(companyId: string | undefined, branchId: string | undefined, assetClass: string) {
    if (!companyId) return null;
    return (
      this.ruleCache.get(this.ruleKey(companyId, branchId, assetClass)) ||
      this.ruleCache.get(this.ruleKey(companyId, undefined, assetClass)) ||
      null
    );
  }

  listQualificationRules(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    applyBranchFence(filter, user);
    if (q.assetClass) filter.assetClass = String(q.assetClass);
    return this.qualificationRules.find(filter).sort({ assetClass: 1, branchId: 1 }).lean();
  }

  async upsertQualificationRule(user: AuthUser, dto: any) {
    const assetClass = String(dto?.assetClass || '').trim();
    if (!assetClass) throw new BadRequestException('assetClass is required');
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    const rule = await this.qualificationRules.findOneAndUpdate(
      { companyId: user.companyId, branchId: branchId ?? null, assetClass },
      {
        $set: {
          companyId: user.companyId,
          branchId,
          assetClass,
          licencePatterns: Array.isArray(dto?.licencePatterns)
            ? dto.licencePatterns.map(String).filter(Boolean).slice(0, 20)
            : [],
          requiredCertifications: Array.isArray(dto?.requiredCertifications)
            ? dto.requiredCertifications.map(String).filter(Boolean).slice(0, 20)
            : [],
          requireBadge: Boolean(dto?.requireBadge),
          requireMedical: dto?.requireMedical !== false,
          requirePoliceVerification: dto?.requirePoliceVerification !== false,
          active: dto?.active !== false,
          updatedBy: user.sub,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await this.refreshQualificationRules();
    return rule;
  }

  async templateFor(companyId: string, branchId: string | undefined, assetClass: string) {
    let template: any = null;
    if (branchId) {
      template = await this.templates.findOne({
        companyId,
        branchId: String(branchId),
        assetClass,
        active: true,
      }).lean();
    }
    if (!template) {
      template = await this.templates.findOne({
        companyId,
        assetClass,
        active: true,
        $or: [{ branchId: { $exists: false } }, { branchId: null }],
      }).lean();
    }
    return template;
  }

  async listTemplates(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    if (q.assetClass) filter.assetClass = q.assetClass;
    return this.templates.find(filter).sort({ assetClass: 1, branchId: 1 }).lean();
  }

  async upsertTemplate(user: AuthUser, dto: any) {
    const assetClass = String(dto?.assetClass || '').trim();
    if (!assetClass) throw new BadRequestException('assetClass is required');
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    const requiredDocs = Array.isArray(dto?.requiredDocs)
      ? [...new Set(dto.requiredDocs.map((d: any) => String(d).trim()).filter(Boolean))]
      : [];
    const doc = await this.templates.findOneAndUpdate(
      { companyId: user.companyId, branchId: branchId ?? null, assetClass },
      {
        $set: {
          companyId: user.companyId,
          branchId,
          assetClass,
          requiredDocs,
          alertDays: Math.max(1, Math.min(365, Number(dto?.alertDays) || 30)),
          blockDispatch: dto?.blockDispatch !== false,
          active: dto?.active !== false,
          updatedBy: user.sub,
        },
        $setOnInsert: { createdBy: user.sub },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    return doc;
  }

  async seedDefaultTemplates(user: AuthUser) {
    const classes: any[] = await this.registry.list(user.companyId);
    let created = 0;
    for (const def of classes) {
      const result = await this.seedTemplateForClass(user, def.code);
      created += result.created;
    }
    return { success: true, created };
  }

  async seedTemplateForClass(user: AuthUser, assetClass: string) {
    const def = await this.registry.get(user.companyId, assetClass).catch(() => null);
    if (!def) return { success: true, created: 0 };
    const existing = await this.templates.findOne({
      companyId: user.companyId,
      assetClass,
      $or: [{ branchId: { $exists: false } }, { branchId: null }],
    });
    if (existing) return { success: true, created: 0, templateId: String(existing._id) };
    const template = await this.templates.create({
      companyId: user.companyId,
      assetClass,
      requiredDocs: def.requiredCompliance || [],
      alertDays: 30,
      blockDispatch: true,
      active: true,
      createdBy: user.sub,
      updatedBy: user.sub,
    });
    return { success: true, created: 1, templateId: String(template._id) };
  }

  async listDocuments(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.assetType) filter.assetType = q.assetType === 'driver' ? 'driver' : 'vehicle';
    if (q.assetId) filter.assetId = String(q.assetId);
    if (q.docType) filter.docType = docTypeKey(q.docType);
    if (q.status && q.status !== 'all') filter.status = String(q.status);
    else if (q.includeHistory !== 'true' && q.includeHistory !== true) {
      filter.status = { $nin: ['superseded', 'deleted'] };
    }
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    if (!this.hasPermission(user, 'drivers.view') && !this.hasPermission(user, 'drivers.manage')) {
      filter.assetType = 'vehicle';
    } else if (!this.hasPermission(user, 'vehicle.documents') && !this.hasPermission(user, 'vehicles.view')) {
      filter.assetType = 'driver';
    }
    const rows: any[] = await this.documents.find(filter).sort({ createdAt: -1 }).limit(1000).lean();
    const vehicleIds = [...new Set(rows.filter((row) => row.assetType === 'vehicle').map((row) => String(row.assetId)))];
    const driverIds = [...new Set(rows.filter((row) => row.assetType === 'driver').map((row) => String(row.assetId)))];
    const [vehicles, drivers] = await Promise.all([
      vehicleIds.length
        ? this.vehicles
            .find({ companyId: user.companyId, _id: { $in: vehicleIds } })
            .select('registrationNumber make model branchId')
            .lean()
        : [],
      driverIds.length
        ? this.drivers
            .find({ companyId: user.companyId, _id: { $in: driverIds } })
            .select('name phone branchId')
            .lean()
        : [],
    ]);
    const labels = new Map<string, { label: string; meta?: string }>();
    for (const vehicle of vehicles as any[]) {
      labels.set(String(vehicle._id), {
        label: vehicle.registrationNumber,
        meta: [vehicle.make, vehicle.model].filter(Boolean).join(' '),
      });
    }
    for (const driver of drivers as any[]) {
      labels.set(String(driver._id), { label: driver.name, meta: driver.phone });
    }
    return rows.map((row) => ({
      ...row,
      docTypeLabel: docTypeLabel(row.docType),
      assetLabel: labels.get(String(row.assetId))?.label || row.assetId,
      assetMeta: labels.get(String(row.assetId))?.meta || '',
    }));
  }

  async listAssets(user: AuthUser, q: any = {}) {
    const branchFilter: any = { companyId: user.companyId };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      branchFilter.branchId = String(q.branchId);
    } else {
      applyBranchFence(branchFilter, user);
    }
    const search = String(q.search || '').trim();
    const searchFilter: any = search
      ? {
          $or: [
            { registrationNumber: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
            { make: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
            { model: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
          ],
        }
      : {};
    const driverSearch: any = search
      ? {
          $or: [
            { name: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
            { phone: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
          ],
        }
      : {};
    const [vehicles, drivers] = await Promise.all([
      this.vehicles
        .find({ ...branchFilter, ...searchFilter })
        .select('registrationNumber make model branchId')
        .sort({ registrationNumber: 1 })
        .limit(1000)
        .lean(),
      this.hasPermission(user, 'drivers.view') || this.hasPermission(user, 'drivers.manage')
        ? this.drivers
            .find({ ...branchFilter, status: { $ne: 'deleted' }, ...driverSearch })
            .select('name phone licenseNumber branchId')
            .sort({ name: 1 })
            .limit(1000)
            .lean()
        : [],
    ]);
    return {
      vehicles: (vehicles as any[]).map((row) => ({
        id: String(row._id),
        label: row.registrationNumber,
        meta: [row.make, row.model].filter(Boolean).join(' '),
        branchId: row.branchId,
      })),
      drivers: (drivers as any[]).map((row) => ({
        id: String(row._id),
        label: row.name,
        meta: [row.phone, row.licenseNumber].filter(Boolean).join(' · '),
        branchId: row.branchId,
      })),
    };
  }

  async upsertDocument(user: AuthUser, dto: any) {
    const assetType: 'vehicle' | 'driver' = dto?.assetType === 'driver' ? 'driver' : 'vehicle';
    this.assertCanWriteAsset(user, assetType);
    const assetId = String(dto?.assetId || '');
    const docType = docTypeKey(dto?.docType);
    if (!assetId || !docType) throw new BadRequestException('assetId and docType are required');
    const model: any = assetType === 'driver' ? this.drivers : this.vehicles;
    const asset: any = await model.findOne({ _id: assetId, companyId: user.companyId }).lean();
    if (!asset) throw new BadRequestException(`${assetType} not found in this company`);
    assertResourceBranch(user, asset.branchId);

    const previousDoc: any = await this.documents
      .findOne({
        companyId: user.companyId,
        assetType,
        assetId,
        docType,
        status: { $nin: ['deleted', 'superseded'] },
      })
      .sort({ createdAt: -1 })
      .lean();
    const validFrom = dto?.validFrom ? new Date(dto.validFrom) : undefined;
    const validTo = dto?.validTo ? new Date(dto.validTo) : undefined;
    if (validTo && Number.isNaN(validTo.getTime())) throw new BadRequestException('validTo is invalid');
    if (validFrom && Number.isNaN(validFrom.getTime())) throw new BadRequestException('validFrom is invalid');
    const status = ['pending', 'verified', 'rejected'].includes(String(dto?.status))
      ? String(dto.status)
      : 'verified';

    const document = await this.documents.create({
      companyId: user.companyId,
      branchId: asset.branchId,
      assetType,
      assetId,
      docType,
      number: dto?.number ? String(dto.number).slice(0, 120) : undefined,
      issuer: dto?.issuer ? String(dto.issuer).slice(0, 160) : undefined,
      validFrom,
      validTo,
      fileRef: dto?.fileRef ? String(dto.fileRef) : undefined,
      status,
      verifiedBy: status === 'pending' ? undefined : user.sub,
      verifiedAt: status === 'pending' ? undefined : new Date(),
      notes: dto?.notes ? String(dto.notes).slice(0, 1000) : undefined,
      version: (previousDoc?.version || 0) + 1,
      supersedesId: previousDoc?._id ? String(previousDoc._id) : undefined,
      metadata: {
        ...(dto?.metadata && typeof dto.metadata === 'object' ? dto.metadata : {}),
        ocrStatus: dto?.metadata?.ocrStatus || 'not_run',
      },
      createdBy: user.sub,
    });
    document.immutableHash = crypto
      .createHash('sha256')
      .update(JSON.stringify({
        companyId: document.companyId,
        branchId: document.branchId,
        assetType: document.assetType,
        assetId: document.assetId,
        docType: document.docType,
        number: document.number,
        issuer: document.issuer,
        validFrom: document.validFrom,
        validTo: document.validTo,
        fileRef: document.fileRef,
        status: document.status,
        verifiedBy: document.verifiedBy,
        verifiedAt: document.verifiedAt,
        version: document.version,
      }))
      .digest('hex');
    await document.save();

    if (previousDoc?._id) {
      await this.documents.updateOne(
        { _id: previousDoc._id, companyId: user.companyId, status: { $nin: ['deleted', 'superseded'] } },
        {
          $set: {
            status: 'superseded',
            supersededAt: new Date(),
            supersededBy: user.sub,
          },
        },
      );
    }
    await this.syncAssetDocument(assetType, assetId, document, user);
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: asset.branchId,
      actorId: user.sub,
      action: previousDoc ? 'compliance.document.revised' : 'compliance.document.created',
      entity: 'complianceDocument',
      entityId: String(document._id),
      before: previousDoc
        ? {
            id: String(previousDoc._id),
            version: previousDoc.version,
            validTo: previousDoc.validTo,
            status: previousDoc.status,
          }
        : undefined,
      after: {
        assetType,
        assetId,
        docType,
        number: document.number,
        validTo: document.validTo,
        fileRef: document.fileRef,
        status: document.status,
        version: document.version,
        ocrStatus: document.metadata?.ocrStatus,
      },
    });
    return document;
  }

  async reviseDocument(user: AuthUser, id: string, dto: any) {
    const existing: any = await this.documents.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!existing) throw new NotFoundException('Document not found');
    this.assertCanWriteAsset(user, existing.assetType);
    assertResourceBranch(user, existing.branchId);
    if (['deleted', 'superseded'].includes(String(existing.status))) {
      throw new BadRequestException('Only the current document version can be edited.');
    }
    const pick = (key: string) => (dto && Object.prototype.hasOwnProperty.call(dto, key) ? dto[key] : existing[key]);
    return this.upsertDocument(user, {
      assetType: existing.assetType,
      assetId: existing.assetId,
      docType: existing.docType,
      number: pick('number'),
      issuer: pick('issuer'),
      validFrom: pick('validFrom'),
      validTo: pick('validTo'),
      fileRef: pick('fileRef'),
      notes: pick('notes'),
      status: pick('status'),
      metadata: { ...(existing.metadata || {}), ...(dto?.metadata || {}) },
    });
  }

  async deleteDocument(user: AuthUser, id: string, reason?: string) {
    const existing: any = await this.documents.findOne({ _id: id, companyId: user.companyId });
    if (!existing) throw new NotFoundException('Document not found');
    this.assertCanWriteAsset(user, existing.assetType);
    assertResourceBranch(user, existing.branchId);
    if (existing.status === 'deleted') return { success: true, alreadyDeleted: true };
    if (existing.status === 'superseded') {
      throw new BadRequestException('Only the current document version can be deleted.');
    }
    const note = String(reason || '').trim().slice(0, 1000);
    existing.status = 'deleted';
    existing.deletedAt = new Date();
    existing.deletedBy = user.sub;
    existing.deleteReason = note || undefined;
    await existing.save();
    await this.removeAssetDocument(existing.assetType, existing.assetId, existing.docType, user);
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: existing.branchId,
      actorId: user.sub,
      action: 'compliance.document.deleted',
      entity: 'complianceDocument',
      entityId: String(existing._id),
      before: {
        assetType: existing.assetType,
        assetId: existing.assetId,
        docType: existing.docType,
        number: existing.number,
        validTo: existing.validTo,
        version: existing.version,
        status: 'active',
      },
      after: { status: 'deleted', reason: note || null },
    });
    return { success: true };
  }

  private async syncAssetDocument(
    assetType: 'vehicle' | 'driver',
    assetId: string,
    document: any,
    user: AuthUser,
  ) {
    const complianceValue = {
      number: document.number,
      issuer: document.issuer,
      validFrom: document.validFrom,
      validTo: document.validTo,
      fileRef: document.fileRef,
      verifiedAt: document.verifiedAt,
    };
    if (assetType === 'vehicle') {
      const vehicle: any = await this.vehicles.findOne({ _id: assetId, companyId: user.companyId });
      if (!vehicle) return;
      const rows = Array.isArray(vehicle.documents) ? [...vehicle.documents] : [];
      const next = {
        type: docTypeLabel(document.docType),
        number: document.number,
        expiry: document.validTo,
        fileRef: document.fileRef,
        status: document.status,
        version: document.version,
        documentId: String(document._id),
      };
      const index = rows.findIndex((row: any) => docTypeKey(row?.type) === document.docType);
      if (index >= 0) rows[index] = { ...rows[index], ...next };
      else rows.push(next);
      vehicle.documents = rows;
      vehicle.compliance = { ...(vehicle.compliance || {}), [document.docType]: complianceValue };
      vehicle.markModified?.('documents');
      vehicle.markModified?.('compliance');
      await vehicle.save();
      return;
    }

    const driver: any = await this.drivers.findOne({ _id: assetId, companyId: user.companyId });
    if (!driver) return;
    const rows = Array.isArray(driver.documents) ? [...driver.documents] : [];
    const next = {
      type: docTypeLabel(document.docType),
      number: document.number,
      expiry: document.validTo,
      fileRef: document.fileRef,
      status: document.status,
      version: document.version,
      documentId: String(document._id),
    };
    const index = rows.findIndex((row: any) => docTypeKey(row?.type) === document.docType);
    if (index >= 0) rows[index] = { ...rows[index], ...next };
    else rows.push(next);
    driver.documents = rows;
    driver.compliance = { ...(driver.compliance || {}), [document.docType]: complianceValue };
    if (document.docType === 'license') {
      driver.licenseNumber = document.number || driver.licenseNumber;
      driver.licenseExpiry = document.validTo || driver.licenseExpiry;
      driver.licenseDocUrl = document.fileRef || driver.licenseDocUrl;
    } else if (document.docType === 'badge') {
      driver.badgeNumber = document.number || driver.badgeNumber;
      driver.badgeExpiry = document.validTo || driver.badgeExpiry;
      driver.badgeDocUrl = document.fileRef || driver.badgeDocUrl;
    } else if (document.docType === 'medical') {
      driver.medicalExpiry = document.validTo || driver.medicalExpiry;
    } else if (document.docType === 'police_verification') {
      driver.policeVerificationExpiry = document.validTo || driver.policeVerificationExpiry;
      driver.pccDocUrl = document.fileRef || driver.pccDocUrl;
    } else if (document.docType === 'aadhaar') {
      driver.aadhaarDocUrl = document.fileRef || driver.aadhaarDocUrl;
    }
    driver.markModified?.('documents');
    driver.markModified?.('compliance');
    await driver.save();
  }

  private async removeAssetDocument(
    assetType: 'vehicle' | 'driver',
    assetId: string,
    docType: string,
    user: AuthUser,
  ) {
    const model: any = assetType === 'driver' ? this.drivers : this.vehicles;
    const asset: any = await model.findOne({ _id: assetId, companyId: user.companyId });
    if (!asset) return;
    asset.documents = (Array.isArray(asset.documents) ? asset.documents : []).filter(
      (row: any) => docTypeKey(row?.type) !== docType,
    );
    if (asset.compliance && Object.prototype.hasOwnProperty.call(asset.compliance, docType)) {
      delete asset.compliance[docType];
      asset.markModified?.('compliance');
    }
    if (assetType === 'driver') {
      if (docType === 'license') {
        asset.licenseDocUrl = undefined;
        asset.licenseExpiry = undefined;
      } else if (docType === 'badge') {
        asset.badgeDocUrl = undefined;
        asset.badgeExpiry = undefined;
      } else if (docType === 'medical') {
        asset.medicalExpiry = undefined;
      } else if (docType === 'police_verification') {
        asset.pccDocUrl = undefined;
        asset.policeVerificationExpiry = undefined;
      } else if (docType === 'aadhaar') {
        asset.aadhaarDocUrl = undefined;
      }
    }
    asset.markModified?.('documents');
    await asset.save();
  }

  private async complianceEnforced(companyId: string, vehicle: any): Promise<boolean> {
    // BranchConfig can override the workspace/env default per branch.
    try {
      const config = await this.branchConfig.resolve(companyId, vehicle.branchId);
      const effective = config.effective ?? {};
      if (vehicle.assetClass && vehicle.assetClass !== 'car') {
        return effective.enforceNonCarCompliance !== false;
      }
      // C1: car compliance is default-on. Turning it off requires an explicit
      // reason recorded on the branch config (template changes are audited).
      if (effective.enforceCarCompliance === false) {
        return Boolean(String(effective.complianceOverrideReason || '').trim());
      }
      return true;
    } catch {
      return true;
    }
  }

  private findDoc(vehicle: any, key: string): any {
    const compliance = vehicle.compliance ?? {};
    if (compliance[key] && typeof compliance[key] === 'object') return compliance[key];
    // Legacy seeded/imported vehicles keep papers in the embedded `documents`
    // array with human labels ("Registration Certificate (RC)", etc.). Honour
    // those rows so compliance checks do not report them as missing.
    if (Array.isArray(vehicle.documents)) {
      const legacy = vehicle.documents.find(
        (doc: any) => doc && typeof doc === 'object' && docTypeKey(doc.type || doc.name || doc.docType) === key,
      );
      if (legacy) return legacy;
    }
    if (key === 'gps') return compliance.gpsDevice ?? compliance.gps;
    if (key.startsWith('permit_')) {
      const wanted = PERMIT_MAP[key] ?? [key];
      const permits: any[] = Array.isArray(compliance.permits) ? compliance.permits : [];
      const found = permits.find((p) => wanted.includes(String(p?.type || '').toLowerCase()));
      if (found) return found;
      const nested = compliance.permits && typeof compliance.permits === 'object' && !Array.isArray(compliance.permits)
        ? compliance.permits[key]
        : null;
      if (nested) return nested;
    }
    return null;
  }

  private expiryOf(doc: any): number | null {
    const raw = doc?.validTo ?? doc?.expiry ?? doc?.expiresAt ?? doc?.validUntil;
    if (!raw) return null;
    const t = new Date(raw).getTime();
    return Number.isFinite(t) ? t : null;
  }

  async evaluateVehicle(companyId: string, vehicle: any, lookupCache?: Map<string, any>) {
    // Optional per-request memo: report loops evaluate many vehicles of the
    // same class/branch and would otherwise repeat these queries per row.
    // Cache the in-flight promise, not the resolved value: reports evaluate a
    // batch with Promise.all, so every row checks the cache before the first
    // lookup resolves. Storing the promise dedupes that burst into one query.
    const memo = <T>(key: string, load: () => Promise<T>): Promise<T> => {
      if (!lookupCache) return load();
      const hit = lookupCache.get(key);
      if (hit) return hit as Promise<T>;
      const pending = load();
      lookupCache.set(key, pending);
      return pending;
    };
    const classKey = `def:${vehicle.assetClass || 'car'}`;
    const def: any = await memo(classKey, () =>
      this.registry.get(companyId, vehicle.assetClass || 'car'),
    );
    const templateKey = `tpl:${vehicle.branchId || ''}:${vehicle.assetClass || 'car'}`;
    const template: any = await memo(templateKey, () =>
      this.templateFor(companyId, vehicle.branchId, vehicle.assetClass || 'car'),
    );
    const required: string[] = template?.requiredDocs?.length
      ? template.requiredDocs
      : (def.requiredCompliance ?? []);
    const missing: string[] = [];
    const expired: string[] = [];
    const expiring: string[] = [];
    const now = Date.now();
    const alertDays = Math.max(1, Number(template?.alertDays) || ALERT_DAYS);
    const horizon = now + alertDays * 86400000;

    for (const key of required) {
      const doc = this.findDoc(vehicle, key);
      if (!doc) {
        missing.push(key);
        continue;
      }
      const expiry = this.expiryOf(doc);
      if (expiry === null) {
        expired.push(`${key} (no expiry date)`);
      } else if (expiry < now) {
        expired.push(key);
      } else if (expiry <= horizon) {
        expiring.push(key);
      }
    }

    const branchEnforced = await memo(
      `enf:${vehicle.branchId || ''}:${vehicle.assetClass || 'car'}`,
      () => this.complianceEnforced(companyId, vehicle),
    );
    const enforced = branchEnforced && template?.blockDispatch !== false;
    const allowed = !enforced || (missing.length === 0 && expired.length === 0);
    return {
      assetClass: vehicle.assetClass || 'car',
      required,
      missing,
      expired,
      expiring,
      enforced,
      allowed,
    };
  }

  async assertVehicleDispatchable(companyId: string, vehicle: any): Promise<void> {
    const result = await this.evaluateVehicle(companyId, vehicle);
    if (!result.allowed) {
      const parts = [
        result.missing.length
          ? `missing: ${result.missing.map((key) => `${docTypeLabel(key)} (${key})`).join(', ')}`
          : '',
        result.expired.length ? `expired: ${result.expired.map((key) => `${docTypeLabel(key)} (${key})`).join(', ')}` : '',
      ].filter(Boolean).join('; ');
      throw new ForbiddenException({
        message:
          `Asset ${vehicle.registrationNumber || vehicle._id} is blocked by compliance (${parts}). ` +
          'Add or renew these papers under Fleet → vehicle → Legal status before dispatch.',
        code: 'COMPLIANCE_BLOCKED',
        missing: result.missing,
        expired: result.expired,
        vehicleId: vehicle._id ? String(vehicle._id) : undefined,
      });
    }
  }

  /** Normalise licence text so seeded rules match descriptive Indian classes. */
  private licenceMatchText(value: string) {
    const text = String(value || '').toUpperCase();
    const extra: string[] = [];
    if (/LMV|LIGHT(\s+MOTOR)?\s+VEHICLE|LIGHT\b/.test(text)) extra.push('LMV');
    if (/HMV|HGMV|HEAVY|TRANSPORT/.test(text)) extra.push('HMV');
    if (/MCWG|MOTOR\s*CYCLE|MOTORCYCLE/.test(text)) extra.push('MCWG');
    if (/MCWOG/.test(text)) extra.push('MCWOG');
    return [text, ...extra].join(' ');
  }

  /** Qualification check for the selected asset class. */
  evaluateDriver(assetClass: string, driver: any) {
    const reasons: string[] = [];
    const cls = String(assetClass || 'car');
    const licenceClass = String(driver?.licenseClass || driver?.licenseType || '').toUpperCase();
    const licenceMatch = this.licenceMatchText(licenceClass);
    const qualifications = Array.isArray(driver?.assetClasses) ? driver.assetClasses.map(String) : [];
    if (qualifications.length > 0 && !qualifications.includes(cls)) {
      reasons.push(`not qualified for ${cls}`);
    }

    const rule = this.ruleFor(driver?.companyId, driver?.branchId, cls);
    if (rule) {
      const patterns: string[] = Array.isArray(rule.licencePatterns) ? rule.licencePatterns : [];
      if (patterns.length > 0 && !patterns.some((pattern) => {
        try {
          return new RegExp(String(pattern), 'i').test(licenceMatch);
        } catch {
          return licenceClass.includes(String(pattern).toUpperCase());
        }
      })) {
        reasons.push(`licence must match ${patterns.join(' / ')}`);
      }
      if (rule.requireBadge) {
        const badge = driver?.badgeExpiry ? new Date(driver.badgeExpiry).getTime() : null;
        if (!badge || badge < Date.now()) reasons.push('valid badge required');
      }
      const requiredCerts: string[] = Array.isArray(rule.requiredCertifications) ? rule.requiredCertifications : [];
      if (requiredCerts.length > 0) {
        const certs: any[] = Array.isArray(driver?.operatorCertifications) ? driver.operatorCertifications : [];
        const missingCert = requiredCerts.find((wanted) => {
          const re = new RegExp(String(wanted), 'i');
          return !certs.some((cert) => {
            const label = `${cert?.type || ''} ${cert?.name || ''} ${cert?.class || ''}`;
            const exp = cert?.validTo ? new Date(cert.validTo).getTime() : null;
            return re.test(label) && (!exp || exp > Date.now());
          });
        });
        if (missingCert) reasons.push(`${missingCert} certification required`);
      }
      const licenceExpiry = driver?.licenseExpiry ? new Date(driver.licenseExpiry).getTime() : null;
      if (licenceExpiry && licenceExpiry < Date.now()) reasons.push('driving licence expired');
      if (rule.requireMedical !== false) {
        const medicalExpiry = driver?.medicalExpiry ? new Date(driver.medicalExpiry).getTime() : null;
        if (medicalExpiry && medicalExpiry < Date.now()) reasons.push('medical fitness expired');
      }
      if (rule.requirePoliceVerification !== false) {
        const policeExpiry = driver?.policeVerificationExpiry ? new Date(driver.policeVerificationExpiry).getTime() : null;
        if (policeExpiry && policeExpiry < Date.now()) reasons.push('police verification expired');
      }
      return { allowed: reasons.length === 0, reasons, assetClass: cls, ruleBased: true };
    }

    if (cls === 'bike') {
      if (!licenceMatch.includes('MCWG') && !licenceMatch.includes('MCWOG')) {
        reasons.push('MCWG licence required');
      }
    } else if (['tempo', 'bus', 'truck', 'trailer'].includes(cls)) {
      if (!/HMV|HGMV|TRANS|HEAVY|TRANSPORT/.test(licenceClass)) {
        reasons.push('HMV/transport licence required');
      }
      if (cls === 'bus') {
        const badge = driver?.badgeExpiry ? new Date(driver.badgeExpiry).getTime() : null;
        if (!badge || badge < Date.now()) reasons.push('valid bus badge required');
      }
    } else if (['jcb', 'crane', 'equipment'].includes(cls)) {
      const certs: any[] = Array.isArray(driver?.operatorCertifications) ? driver.operatorCertifications : [];
      const wanted = cls === 'crane' ? /crane|rigger/i : cls === 'jcb' ? /jcb|excavator/i : /operator|equipment/i;
      const valid = certs.some((c) => {
        const label = `${c?.type || ''} ${c?.name || ''} ${c?.class || ''}`;
        const exp = c?.validTo ? new Date(c.validTo).getTime() : null;
        return wanted.test(label) && (!exp || exp > Date.now());
      });
      if (!valid) reasons.push(`${cls} operator certification required`);
    }

    const licenceExpiry = driver?.licenseExpiry ? new Date(driver.licenseExpiry).getTime() : null;
    if (licenceExpiry && licenceExpiry < Date.now()) reasons.push('driving licence expired');
    const medicalExpiry = driver?.medicalExpiry ? new Date(driver.medicalExpiry).getTime() : null;
    if (medicalExpiry && medicalExpiry < Date.now()) reasons.push('medical fitness expired');
    const policeExpiry = driver?.policeVerificationExpiry ? new Date(driver.policeVerificationExpiry).getTime() : null;
    if (policeExpiry && policeExpiry < Date.now()) reasons.push('police verification expired');

    return { allowed: reasons.length === 0, reasons, assetClass: cls };
  }

  assertDriverEligible(assetClass: string, driver: any): void {
    const result = this.evaluateDriver(assetClass, driver);
    if (!result.allowed) {
      throw new ForbiddenException(
        `Driver ${driver?.name || driver?._id} is not eligible for ${assetClass}: ${result.reasons.join('; ')}`,
      );
    }
  }

  listRenewalTasks(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    applyBranchFence(filter, user);
    if (q.status) filter.status = String(q.status);
    if (q.assetId) filter.assetId = String(q.assetId);
    return this.renewalTasks.find(filter).sort({ dueAt: 1, createdAt: -1 }).limit(500).lean();
  }

  async generateRenewalTasksForCompany(companyId: string, days = 30) {
    const user = {
      sub: 'scheduler',
      email: 'scheduler@system.local',
      companyId,
      branchIds: [],
      allBranches: true,
      roleIds: [],
      permissions: [],
    } as AuthUser;
    return this.generateRenewalTasks(user, { days });
  }

  async generateRenewalTasks(user: AuthUser, body: { days?: number; owner?: string; escalationDays?: number } = {}) {
    const result: any = await this.expiring(user, Math.min(180, Math.max(1, Number(body.days) || 30)));
    let created = 0;
    let updated = 0;
    for (const row of result.data || []) {
      const dueAt = row.expiry ? new Date(row.expiry) : new Date();
      const res = await this.renewalTasks.updateOne(
        {
          companyId: user.companyId,
          assetType: 'vehicle',
          assetId: String(row.vehicleId),
          docType: String(row.document),
        },
        {
          $setOnInsert: {
            companyId: user.companyId,
            branchId: row.branchId,
            assetType: 'vehicle',
            assetId: String(row.vehicleId),
            assetLabel: row.registrationNumber,
            docType: String(row.document),
            dueAt,
            status: 'open',
            owner: body.owner ? String(body.owner).slice(0, 160) : undefined,
            escalationDays: Math.max(0, Math.min(60, Number(body.escalationDays) || 3)),
            createdBy: user.sub,
          },
        },
        { upsert: true },
      );
      if (res.upsertedCount) created += 1;
      else updated += 1;
    }
    return { success: true, created, existing: updated, sourceRows: result.data?.length || 0 };
  }

  async updateRenewalTask(user: AuthUser, id: string, dto: any) {
    const task: any = await this.renewalTasks.findOne({ _id: id, companyId: user.companyId });
    if (!task) throw new BadRequestException('Renewal task not found');
    assertResourceBranch(user, task.branchId);
    if (dto?.status !== undefined) {
      if (!['open', 'in_progress', 'done', 'escalated', 'cancelled'].includes(String(dto.status))) {
        throw new BadRequestException('Invalid renewal task status');
      }
      task.status = dto.status;
      if (dto.status === 'done') task.completedAt = new Date();
    }
    if (dto?.owner !== undefined) task.owner = dto.owner ? String(dto.owner).slice(0, 160) : undefined;
    if (dto?.notes !== undefined) task.notes = dto.notes ? String(dto.notes).slice(0, 2000) : undefined;
    if (dto?.dueAt !== undefined) {
      const due = new Date(dto.dueAt);
      if (Number.isNaN(due.getTime())) throw new BadRequestException('Invalid due date');
      task.dueAt = due;
    }
    await task.save();
    return task;
  }

  async escalateOverdueRenewalTasks(user: AuthUser) {
    const result = await this.renewalTasks.updateMany(
      { companyId: user.companyId, status: { $in: ['open', 'in_progress'] }, dueAt: { $lt: new Date() } },
      { $set: { status: 'escalated', escalatedAt: new Date() } },
    );
    return { success: true, escalated: result.modifiedCount };
  }

  private auditPackSignature(hash: string) {
    const secret = process.env.AUDIT_PACK_SECRET || process.env.JWT_ACCESS_SECRET || 'dev-audit-pack-secret';
    return crypto.createHmac('sha256', secret).update(String(hash)).digest('hex');
  }

  async auditPack(user: AuthUser, q: any = {}) {
    const branchId = q.branchId && q.branchId !== 'all' ? String(q.branchId) : undefined;
    const filter: any = { companyId: user.companyId };
    if (branchId) {
      assertBranchAccess(user, branchId);
      filter.branchId = branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const [vehicles, documents, templates, renewalTasks, incidents, claims, uploads, auditVerification] = await Promise.all([
      this.vehicles.find(filter).select('registrationNumber assetClass branchId compliance status').lean(),
      this.documents.find(filter).sort({ assetType: 1, assetId: 1, docType: 1, version: 1 }).lean(),
      this.templates.find({ companyId: user.companyId, ...(branchId ? { $or: [{ branchId }, { branchId: { $exists: false } }] } : {}) }).lean(),
      this.renewalTasks.find(filter).sort({ dueAt: 1 }).lean(),
      this.incidents.find(filter).sort({ reportedAt: -1 }).limit(2000).lean(),
      this.claims.find(filter).sort({ createdAt: -1 }).limit(2000).lean(),
      this.uploads.find({ companyId: user.companyId })
        .select('filename fileRef mime size sha256 avStatus avCheckedAt avEngine legalHold retentionUntil purpose createdAt')
        .sort({ createdAt: -1 }).limit(2000).lean(),
      this.auditLog.verifyChain(user.companyId, 5000).catch(() => ({ valid: false, checked: 0, error: 'verification unavailable' })),
    ]);
    const vehiclesWithStatus: any[] = [];
    const lookupCache = new Map<string, any>();
    for (const vehicle of vehicles as any[]) {
      vehiclesWithStatus.push({
        ...vehicle,
        complianceStatus: await this.evaluateVehicle(user.companyId, vehicle, lookupCache),
      });
    }
    const generatedAt = new Date();
    const retentionSeconds = 7 * 365 * 24 * 3600;
    const payload = {
      version: 'v1',
      generatedAt: generatedAt.toISOString(),
      generatedBy: user.email,
      branchId: branchId || 'all-assigned',
      counts: {
        vehicles: vehiclesWithStatus.length,
        documents: documents.length,
        templates: templates.length,
        renewalTasks: renewalTasks.length,
        incidents: incidents.length,
        insuranceClaims: claims.length,
        mediaEvidence: uploads.length,
      },
      vehicles: vehiclesWithStatus,
      documents,
      templates,
      renewalTasks,
      incidents,
      insuranceClaims: claims,
      mediaEvidence: uploads,
      auditChain: auditVerification,
      retention: {
        seconds: retentionSeconds,
        until: new Date(generatedAt.getTime() + retentionSeconds * 1000).toISOString(),
        wormNote: 'Payload is persisted with an immutable hash and HMAC signature; legal hold prevents deletion through the application.',
      },
    };
    const hash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    const signature = this.auditPackSignature(hash);
    const pack = await this.auditPacks.create({
      companyId: user.companyId,
      branchId,
      generatedBy: user.email,
      generatedAt,
      sha256: hash,
      signature,
      version: 'v1',
      retentionSeconds,
      retentionUntil: new Date(generatedAt.getTime() + retentionSeconds * 1000),
      legalHold: false,
      payload,
    });
    return {
      ...payload,
      packId: String(pack._id),
      auditHash: hash,
      sha256: hash,
      signature,
      retentionUntil: pack.retentionUntil,
    };
  }

  async listAuditPacks(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.branchId && q.branchId !== 'all') filter.branchId = String(q.branchId);
    return this.auditPacks.find(filter)
      .select('branchId generatedBy generatedAt sha256 signature version retentionUntil legalHold legalHoldReason')
      .sort({ generatedAt: -1 }).limit(100).lean();
  }

  async getAuditPack(user: AuthUser, id: string) {
    const pack: any = await this.auditPacks.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!pack) throw new NotFoundException('Audit pack not found');
    const expected = this.auditPackSignature(pack.sha256);
    const valid = expected.length === String(pack.signature).length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(pack.signature)));
    return { ...pack, signatureValid: valid };
  }

  async setAuditPackLegalHold(user: AuthUser, id: string, dto: { legalHold?: boolean; reason?: string }) {
    const pack: any = await this.auditPacks.findOne({ _id: id, companyId: user.companyId });
    if (!pack) throw new NotFoundException('Audit pack not found');
    pack.legalHold = dto?.legalHold !== false;
    pack.legalHoldReason = dto?.reason ? String(dto.reason).slice(0, 1000) : undefined;
    await pack.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: pack.legalHold ? 'compliance.audit_pack.legal_hold' : 'compliance.audit_pack.legal_hold_released',
      entity: 'complianceAuditPack',
      entityId: String(pack._id),
      after: { legalHold: pack.legalHold, reason: pack.legalHoldReason },
    });
    return pack;
  }

  /** Compliance dashboard: per-vehicle status for the current branch scope. */
  async summary(user: AuthUser, branchId?: string) {
    const filter: any = { companyId: user.companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      filter.branchId = branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const vehicles: any[] = await this.vehicles.find(filter).lean();
    const rows = [];
    const lookupCache = new Map<string, any>();
    const byClass = new Map<string, { assetClass: string; total: number; compliant: number; blocked: number; expiring: number }>();
    for (const v of vehicles) {
      const evalResult = await this.evaluateVehicle(user.companyId, v, lookupCache);
      const status = !evalResult.allowed ? 'blocked' : evalResult.expiring.length ? 'expiring' : 'compliant';
      rows.push({
        vehicleId: String(v._id),
        registrationNumber: v.registrationNumber,
        assetClass: v.assetClass || 'car',
        branchId: v.branchId,
        status,
        missing: evalResult.missing,
        expired: evalResult.expired,
        expiring: evalResult.expiring,
      });
      const key = v.assetClass || 'car';
      const agg = byClass.get(key) ?? { assetClass: key, total: 0, compliant: 0, blocked: 0, expiring: 0 };
      agg.total += 1;
      if (status === 'blocked') agg.blocked += 1;
      else if (status === 'expiring') agg.expiring += 1;
      else agg.compliant += 1;
      byClass.set(key, agg);
    }
    return {
      success: true,
      data: rows,
      summary: {
        total: rows.length,
        blocked: rows.filter((r) => r.status === 'blocked').length,
        expiring: rows.filter((r) => r.status === 'expiring').length,
        compliant: rows.filter((r) => r.status === 'compliant').length,
        byClass: [...byClass.values()],
      },
    };
  }

  async expiring(user: AuthUser, days = 30) {
    const horizon = Date.now() + Math.min(Math.max(Number(days) || 30, 1), 180) * 86400000;
    const filter: any = { companyId: user.companyId };
    applyBranchFence(filter, user);
    const vehicles: any[] = await this.vehicles.find(filter).lean();
    const out: any[] = [];
    const lookupCache = new Map<string, any>();
    for (const v of vehicles) {
      const evaluation = await this.evaluateVehicle(user.companyId, v, lookupCache);
      const rows = [
        ...evaluation.missing.map((key) => ({ key, state: 'missing' as const, expiry: null })),
        ...evaluation.expired.map((key) => ({ key, state: 'expired' as const, expiry: null })),
        ...evaluation.expiring.map((key) => ({ key, state: 'expiring' as const, expiry: null })),
      ];
      for (const row of rows) {
        const doc = this.findDoc(v, row.key);
        const expiry = this.expiryOf(doc);
        if (row.state === 'expiring' && (!expiry || expiry > horizon)) continue;
        out.push({
          vehicleId: String(v._id),
          registrationNumber: v.registrationNumber,
          assetClass: v.assetClass || 'car',
          branchId: v.branchId,
          document: row.key,
          state: row.state,
          expiry: expiry ? new Date(expiry) : null,
        });
      }
    }
    return { success: true, data: out.sort((a, b) => String(a.expiry ?? '').localeCompare(String(b.expiry ?? ''))) };
  }

  /** Upsert one structured compliance document on a vehicle. */
  async upsertVehicleDocument(user: AuthUser, vehicleId: string, dto: any) {
    const vehicle: any = await this.vehicles.findOne({ _id: vehicleId, companyId: user.companyId });
    if (!vehicle) throw new BadRequestException('Vehicle not found');
    assertResourceBranch(user, vehicle.branchId);
    const key = String(dto?.type || '').trim().toLowerCase();
    if (!key || !/^[a-z0-9_]+$/.test(key)) throw new BadRequestException('A valid document type is required');
    const doc = {
      number: dto?.number ? String(dto.number).slice(0, 80) : undefined,
      provider: dto?.provider ? String(dto.provider).slice(0, 120) : undefined,
      policyNo: dto?.policyNo ? String(dto.policyNo).slice(0, 80) : undefined,
      validFrom: dto?.validFrom ? new Date(dto.validFrom) : undefined,
      expiry: dto?.expiry ? new Date(dto.expiry) : undefined,
      validTo: dto?.validTo ? new Date(dto.validTo) : dto?.expiry ? new Date(dto.expiry) : undefined,
      idv: dto?.idv !== undefined ? Number(dto.idv) : undefined,
      fileRef: dto?.fileRef ? String(dto.fileRef) : undefined,
      notes: dto?.notes ? String(dto.notes).slice(0, 500) : undefined,
      verifiedAt: new Date(),
      verifiedBy: user.sub,
    };
    if (key === 'permits') {
      vehicle.compliance = { ...(vehicle.compliance ?? {}), permits: Array.isArray(dto?.permits) ? dto.permits : [] };
    } else {
      vehicle.compliance = { ...(vehicle.compliance ?? {}), [key]: doc };
    }
    await vehicle.save();
    return { success: true, compliance: vehicle.compliance };
  }
}
