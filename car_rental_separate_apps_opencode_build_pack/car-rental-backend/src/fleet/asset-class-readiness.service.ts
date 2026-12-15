import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Vehicle, VehicleDocument } from './schemas/vehicle.schema';
import { RateCard, RateCardDocument } from '../bookings/schemas/rate-card.schema';
import {
  ComplianceTemplate,
  ComplianceTemplateDocument,
} from './schemas/compliance-template.schema';
import {
  ComplianceDocument,
  ComplianceDocumentDocument,
} from './schemas/compliance-document.schema';
import {
  DriverQualificationRule,
  DriverQualificationRuleDocument,
} from './schemas/driver-qualification-rule.schema';
import {
  InspectionTemplate,
  InspectionTemplateDocument,
} from '../inspections/schemas/inspection-template.schema';
import { AssetClassRegistryService } from './asset-class-registry.service';
import { FleetComplianceService } from './fleet-compliance.service';
import { InspectionsService } from '../inspections/inspections.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { assertBranchAccess } from '../common/utils/scope.util';

function branchScope(branchId?: string) {
  return branchId
    ? [{ branchId }, { branchId: null }, { branchId: { $exists: false } }]
    : [];
}

@Injectable()
export class AssetClassReadinessService {
  constructor(
    private readonly registry: AssetClassRegistryService,
    @InjectModel(Vehicle.name) private readonly vehicles: Model<VehicleDocument>,
    @InjectModel(RateCard.name) private readonly rateCards: Model<RateCardDocument>,
    @InjectModel(ComplianceTemplate.name)
    private readonly complianceTemplates: Model<ComplianceTemplateDocument>,
    @InjectModel(ComplianceDocument.name)
    private readonly complianceDocuments: Model<ComplianceDocumentDocument>,
    @InjectModel(DriverQualificationRule.name)
    private readonly qualificationRules: Model<DriverQualificationRuleDocument>,
    @InjectModel(InspectionTemplate.name)
    private readonly inspectionTemplates: Model<InspectionTemplateDocument>,
    private readonly compliance: FleetComplianceService,
    private readonly inspections: InspectionsService,
  ) {}

  async list(user: AuthUser, q: { branchId?: string } = {}) {
    const branchId = q.branchId && q.branchId !== 'all' ? String(q.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    const classes: any[] = await this.registry.list(user.companyId);
    const rows = [];
    for (const def of classes) {
      rows.push(await this.evaluate(user.companyId, def, branchId));
    }
    return {
      branchId: branchId || 'all',
      ready: rows.filter((row) => row.ready).length,
      configured: rows.filter((row) => row.configured).length,
      total: rows.length,
      classes: rows,
    };
  }

  async get(user: AuthUser, code: string, q: { branchId?: string } = {}) {
    const branchId = q.branchId && q.branchId !== 'all' ? String(q.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    const def = await this.registry.get(user.companyId, code);
    return this.evaluate(user.companyId, def, branchId);
  }

  async seed(user: AuthUser, code: string, q: { branchId?: string } = {}) {
    const branchId = q.branchId && q.branchId !== 'all' ? String(q.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    const def = await this.registry.get(user.companyId, code);
    await this.registry.assertEnabled(user.companyId, code);
    if ((def.requiredCompliance || []).length === 0) {
      throw new BadRequestException('This asset class has no required documents to seed');
    }
    const actions: string[] = [];
    const compliance = await this.compliance.seedTemplateForClass(user, code);
    if (compliance.created) actions.push('compliance_template');
    const inspection = await this.inspections.seedTemplateForClass(user, code);
    if (inspection.created) actions.push('inspection_template');
    const existingRule = await this.qualificationRules.findOne({
      companyId: user.companyId,
      assetClass: code,
      active: true,
      ...(branchId ? { $or: branchScope(branchId) } : {}),
    });
    if (!existingRule) {
      const qualifications = (def.operatorQualification || []).map(String);
      const raw = qualifications.join(' ');
      const licencePatterns = ['LMV', 'HMV', 'MCWG', 'MCWOG'].filter((code) =>
        new RegExp(`\\b${code}\\b`, 'i').test(raw),
      );
      const requiredCertifications = qualifications.filter(
        (value: string) =>
          !licencePatterns.some((code) => new RegExp(`\\b${code}\\b`, 'i').test(value)) &&
          !/badge/i.test(value) &&
          !/^(LMV|HMV|MCWG|MCWOG)\b/i.test(value),
      );
      await this.compliance.upsertQualificationRule(user, {
        assetClass: code,
        branchId,
        licencePatterns,
        requiredCertifications,
        requireBadge: /badge/i.test(raw),
        requireMedical: false,
        requirePoliceVerification: false,
        active: true,
      });
      actions.push('driver_rule');
    }
    const readiness = await this.evaluate(user.companyId, def, branchId);
    return {
      success: true,
      code,
      seeded: actions,
      requiresRateCard: !readiness.checks.rateCard,
      readiness,
    };
  }

  private async evaluate(companyId: string, def: any, branchId?: string) {
    const vehicleFilter: any = { companyId, assetClass: def.code, status: { $ne: 'Retired' } };
    if (branchId) vehicleFilter.branchId = branchId;
    const vehicles: any[] = await this.vehicles
      .find(vehicleFilter)
      .select('_id registrationNumber')
      .lean();
    const scope = branchId ? { $or: branchScope(branchId) } : {};
    const [compliance, inspection, rateCard, driverRule] = await Promise.all([
      this.complianceTemplates.findOne({
        companyId,
        assetClass: def.code,
        active: true,
        ...scope,
      }).lean(),
      this.inspectionTemplates.findOne({ companyId, assetClass: def.code, active: true }).lean(),
      this.rateCards.findOne({
        companyId,
        assetClass: def.code,
        active: true,
        ...scope,
      }).lean(),
      this.qualificationRules.findOne({
        companyId,
        assetClass: def.code,
        active: true,
        ...scope,
      }).lean(),
    ]);

    const required = (def.requiredCompliance || []).map(String);
    let documentCoverage = 1;
    let coveredDocuments = 0;
    const expectedDocuments = vehicles.length * required.length;
    if (expectedDocuments > 0) {
      const docs: any[] = await this.complianceDocuments
        .find({
          companyId,
          assetType: 'vehicle',
          assetId: { $in: vehicles.map((vehicle) => String(vehicle._id)) },
          docType: { $in: required },
          status: 'verified',
          $or: [{ validTo: { $exists: false } }, { validTo: null }, { validTo: { $gte: new Date() } }],
        })
        .select('assetId docType')
        .lean();
      const seen = new Set(docs.map((doc) => `${doc.assetId}:${doc.docType}`));
      coveredDocuments = seen.size;
      documentCoverage = Math.min(1, seen.size / expectedDocuments);
    }

    const checks = {
      complianceTemplate: Boolean(compliance),
      inspectionTemplate: Boolean(inspection),
      rateCard: Boolean(rateCard),
      driverRule: (def.operatorQualification || []).length === 0 ? true : Boolean(driverRule),
      documents: documentCoverage >= 1,
    };
    const met = Object.values(checks).filter(Boolean).length + (vehicles.length > 0 ? 1 : 0);
    const score = Math.round((met / 6) * 100);
    const configured = checks.complianceTemplate && checks.inspectionTemplate && checks.rateCard && checks.driverRule;
    const missing: string[] = [];
    if (!checks.complianceTemplate) missing.push('compliance_template');
    if (!checks.inspectionTemplate) missing.push('inspection_template');
    if (!checks.driverRule) missing.push('driver_rule');
    if (!checks.rateCard) missing.push('rate_card');
    if (vehicles.length === 0) missing.push('vehicles');
    else if (!checks.documents) missing.push('vehicle_documents');
    return {
      code: def.code,
      label: def.label,
      meterType: def.meterType,
      bookingTemplate: def.bookingTemplate,
      requiredCompliance: required,
      operatorQualification: def.operatorQualification || [],
      vehicles: vehicles.length,
      documentCoverage: Math.round(documentCoverage * 100),
      coveredDocuments,
      expectedDocuments,
      checks,
      configured,
      ready: configured && vehicles.length > 0 && checks.documents,
      score,
      missing,
      actions: missing,
    };
  }
}
