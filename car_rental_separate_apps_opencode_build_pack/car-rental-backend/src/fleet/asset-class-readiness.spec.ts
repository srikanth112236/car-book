import { AssetClassReadinessService } from './asset-class-readiness.service';

function chain(value: any) {
  const q: any = {
    select: () => q,
    lean: async () => value,
  };
  return q;
}

describe('asset class readiness', () => {
  it('scores a class with a missing rate card and reports the missing action', async () => {
    const svc: any = Object.create(AssetClassReadinessService.prototype);
    svc.registry = {
      get: jest.fn(async () => ({
        code: 'car',
        label: 'Car',
        meterType: 'km',
        bookingTemplate: 'car_self_drive',
        requiredCompliance: ['rc'],
        operatorQualification: ['LMV'],
      })),
    };
    svc.vehicles = { find: jest.fn(() => chain([{ _id: 'v1', registrationNumber: 'KA-01' }])) };
    svc.complianceTemplates = { findOne: jest.fn(() => chain({ _id: 'ct1' })) };
    svc.inspectionTemplates = { findOne: jest.fn(() => chain({ _id: 'it1' })) };
    svc.rateCards = { findOne: jest.fn(() => chain(null)) };
    svc.qualificationRules = { findOne: jest.fn(() => chain({ _id: 'qr1' })) };
    svc.complianceDocuments = {
      find: jest.fn(() => chain([{ assetId: 'v1', docType: 'rc' }])),
    };

    const result = await svc.get({ companyId: 'comp1', permissions: ['vehicles.view'] } as any, 'car');

    expect(result.score).toBe(83);
    expect(result.ready).toBe(false);
    expect(result.configured).toBe(false);
    expect(result.missing).toContain('rate_card');
    expect(result.checks).toMatchObject({
      complianceTemplate: true,
      inspectionTemplate: true,
      rateCard: false,
      driverRule: true,
      documents: true,
    });
  });

  it('marks a fully configured class with vehicles and documents ready', async () => {
    const svc: any = Object.create(AssetClassReadinessService.prototype);
    svc.registry = {
      get: jest.fn(async () => ({
        code: 'bike',
        label: 'Bike',
        meterType: 'km',
        bookingTemplate: 'bike_self_drive',
        requiredCompliance: ['rc'],
        operatorQualification: ['MCWG'],
      })),
    };
    svc.vehicles = { find: jest.fn(() => chain([{ _id: 'v1' }])) };
    svc.complianceTemplates = { findOne: jest.fn(() => chain({ _id: 'ct1' })) };
    svc.inspectionTemplates = { findOne: jest.fn(() => chain({ _id: 'it1' })) };
    svc.rateCards = { findOne: jest.fn(() => chain({ _id: 'rc1' })) };
    svc.qualificationRules = { findOne: jest.fn(() => chain({ _id: 'qr1' })) };
    svc.complianceDocuments = { find: jest.fn(() => chain([{ assetId: 'v1', docType: 'rc' }])) };

    const result = await svc.get({ companyId: 'comp1', permissions: ['vehicles.view'] } as any, 'bike');
    expect(result.score).toBe(100);
    expect(result.ready).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it('seeds compliance, checklist and a driver rule but leaves the rate card to the business', async () => {
    const svc: any = Object.create(AssetClassReadinessService.prototype);
    const def = {
      code: 'car',
      label: 'Car',
      meterType: 'km',
      bookingTemplate: 'car_self_drive',
      requiredCompliance: ['rc', 'insurance', 'puc'],
      operatorQualification: ['LMV or HMV'],
    };
    svc.registry = {
      get: jest.fn(async () => def),
      assertEnabled: jest.fn(async () => undefined),
    };
    svc.compliance = {
      seedTemplateForClass: jest.fn(async () => ({ created: 1 })),
      upsertQualificationRule: jest.fn(async () => ({})),
    };
    svc.inspections = { seedTemplateForClass: jest.fn(async () => ({ created: 1 })) };
    const noRule: any = { lean: async () => null, then: (resolve: any) => resolve(null) };
    let rulePresent = false;
    svc.qualificationRules = {
      findOne: jest.fn(() => (rulePresent ? chain({ _id: 'qr1' }) : noRule)),
    };
    svc.vehicles = { find: jest.fn(() => chain([{ _id: 'v1' }])) };
    svc.complianceTemplates = { findOne: jest.fn(() => chain({ _id: 'ct1' })) };
    svc.inspectionTemplates = { findOne: jest.fn(() => chain({ _id: 'it1' })) };
    svc.rateCards = { findOne: jest.fn(() => chain(null)) };
    svc.complianceDocuments = { find: jest.fn(() => chain([])) };
    svc.compliance.upsertQualificationRule.mockImplementation(async () => {
      rulePresent = true;
      return {};
    });

    const result = await svc.seed(
      { companyId: 'comp1', sub: 'u1', permissions: ['vehicles.manage'] } as any,
      'car',
    );

    expect(result.seeded).toEqual(['compliance_template', 'inspection_template', 'driver_rule']);
    expect(result.requiresRateCard).toBe(true);
    expect(result.readiness.checks).toMatchObject({
      complianceTemplate: true,
      inspectionTemplate: true,
      rateCard: false,
      driverRule: true,
    });
    expect(svc.compliance.upsertQualificationRule).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        assetClass: 'car',
        licencePatterns: ['LMV', 'HMV'],
        requiredCertifications: [],
        requireBadge: false,
        requireMedical: false,
        requirePoliceVerification: false,
      }),
    );
  });
});
