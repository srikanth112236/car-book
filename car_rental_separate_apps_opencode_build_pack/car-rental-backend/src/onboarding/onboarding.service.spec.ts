import { BadRequestException } from '@nestjs/common';
import { OnboardingService } from './onboarding.service';
import { RENTAL_MODELS } from '../catalog/taxonomy';

function thenableWithLean<T>(value: T): any {
  const promise: any = Promise.resolve(value);
  promise.lean = async () => value;
  promise.select = () => promise;
  return promise;
}

function buildService(overrides: {
  tenant?: any;
  settingsDoc?: any;
  branch?: any;
  role?: any;
  existingPackageNames?: string[];
  vehicleRows?: any[];
} = {}) {
  const state: any = {
    tenant: {
      _id: 't1',
      companyId: 'c1',
      name: 'Sunrise Rentals',
      status: 'active',
      onboardingCompleted: false,
      onboardingSkipped: false,
      onboardingStep: 1,
      onboardingDraft: {},
      onboardingChecklist: {},
      save: jest.fn(async () => undefined),
      ...overrides.tenant,
    },
    settings: overrides.settingsDoc || {
      companyName: 'Sunrise Rentals',
      bookingRules: { turnaroundMinutes: 15 },
      paymentSettings: { acceptedPaymentMethods: ['Cash'] },
      enabledAssetClasses: ['car'],
    },
    branch: {
      _id: 'b1',
      name: 'Main Hub',
      code: 'HUB-01',
      city: 'Hyderabad',
      address: 'Road 1',
      phone: '9999999999',
      isDefault: true,
      save: jest.fn(async () => undefined),
      ...overrides.branch,
    },
    packages: overrides.existingPackageNames || [],
  };
  const tenants: any = {
    findOne: jest.fn(() => thenableWithLean(state.tenant)),
  };
  const settings: any = {
    findOne: jest.fn(() => thenableWithLean(state.settings)),
    findOneAndUpdate: jest.fn(async () => ({ _id: 's1', ...state.settings })),
  };
  const branches: any = {
    findOne: jest.fn(() => {
      const p: any = Promise.resolve(state.branch);
      p.lean = async () => state.branch;
      return p;
    }),
    create: jest.fn(async () => state.branch),
  };
  const createdVehicles: any[] = [];
  const vehicles: any = {
    findOne: jest.fn(() => thenableWithLean(null)),
    find: jest.fn(() => ({
      select: () => ({
        lean: async () => [...(overrides.vehicleRows ?? []), ...createdVehicles],
      }),
    })),
    create: jest.fn(async (doc: any) => {
      createdVehicles.push(doc);
      return doc;
    }),
    countDocuments: jest.fn(async () => (overrides.vehicleRows ?? []).length + createdVehicles.length),
  };
  const createdPackages: any[] = [];
  const packages: any = {
    find: jest.fn(() => ({
      select: () => ({
        lean: async () => state.packages.map((name: string) => ({ name })),
      }),
    })),
    create: jest.fn(async (doc: any) => {
      createdPackages.push(doc);
      return doc;
    }),
    countDocuments: jest.fn(async () => 0),
  };
  const existingUsers: any[] = [];
  const users: any = {
    findOne: jest.fn(() => thenableWithLean(null)),
    countDocuments: jest.fn(async () => 0),
    findById: jest.fn(() => ({ select: () => ({ lean: async () => ({ tourAutoDisabled: false }) }) })),
  };
  const roles: any = {
    findOne: jest.fn(() => thenableWithLean(overrides.role || { _id: 'role1', name: 'Branch Manager', permissions: [] })),
  };
  const quotas: any = {
    assertCanAdd: jest.fn(async () => undefined),
    snapshot: jest.fn(async () => ({ usage: {} })),
    resolveFeatures: jest.fn(async () => ({})),
  };
  const invites: any[] = [];
  const usersService: any = {
    create: jest.fn(async (_u: any, dto: any) => {
      invites.push(dto);
      return {
        _id: `user-${invites.length}`,
        email: dto.email,
        tempPassword: 'TempPass#123',
        inviteUrl: `http://localhost:5174/accept-invite?token=abc${invites.length}`,
      };
    }),
  };
  const auditLog: any = { write: jest.fn(async () => undefined) };
  const serviceOfferings: any = {
    saveAll: jest.fn(async (_u: any, body: any) => {
      const offerings = (body?.offerings || []).map((offering: any) => ({ ...offering, configured: true }));
      return {
        offerings,
        summary: { total: offerings.length, enabled: offerings.filter((offering: any) => offering.enabled).length },
      };
    }),
  };
  const svc = new OnboardingService(
    tenants,
    settings,
    branches,
    vehicles,
    packages,
    users,
    roles,
    quotas,
    usersService,
    auditLog,
    serviceOfferings,
  );
  return {
    svc,
    state,
    mocks: { tenants, settings, branches, vehicles, packages, users, roles, quotas, usersService, auditLog, serviceOfferings },
    createdVehicles,
    createdPackages,
    invites,
  };
}

const user: any = { sub: 'u1', companyId: 'c1', email: 'owner@example.com', role: 'TENANT_ADMIN', permissions: ['*'] };

function validPayload() {
  return {
    business: {
      companyName: 'Sunrise Car Rentals',
      contactPhone: '+91 98765 43210',
      contactEmail: 'hello@sunrise.test',
      website: 'https://sunrise.test',
      address: '12 Main Road',
      city: 'Hyderabad',
      state: 'Telangana',
      pincode: '500032',
      gstin: '36AAAAA0000A1Z5',
      stateCode: '36',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    },
    branch: { name: 'Hyderabad Main Hub', code: 'hyd-01', city: 'Hyderabad', address: '12 Main Road', phone: '+91 98765 43210' },
    enabledAssetClasses: ['car'],
    rentalModels: ['selfDrive', 'chauffeur'],
    vehicles: [
      { registrationNumber: 'ts09ab1234', assetClass: 'car', model: 'Honda City', fuelType: 'Petrol', seats: 5, pricePerDay: 2500, attrs: { transmission: 'Automatic', ac: true } },
    ],
    packages: [
      {
        name: 'Sedan 8H / 80KM', vehicleCategory: 'Sedan', assetClass: 'car', tripType: 'Local Rental (Hourly)',
        hours: 8, km: 80, basePrice: 2499, extraKmRate: 18, extraHourRate: 250, driverAllowance: 0, driverPerDay: 600,
      },
    ],
    pricing: {
      minRentalHours: 4, maxRentalDays: 30, securityDeposit: 3000, extraKmRate: 15, lateFee: 500,
      doorstepFee: 499, fuelPolicy: 'Same to Same', gstEnabled: true, taxRate: 18,
      acceptedPaymentMethods: ['Cash', 'UPI'],
    },
    team: [{ name: 'Priya Sharma', email: 'Priya@Sunrise.test', phone: '8888888888', role: 'branchManager' }],
  };
}

describe('OnboardingService', () => {
  it('returns the first-run route for an incomplete tenant and resumable draft state', async () => {
    const { svc } = buildService({ tenant: { onboardingStep: 3, onboardingDraft: { rentalModels: ['selfDrive'] } } });
    const state = await svc.getState(user);
    expect(state.completed).toBe(false);
    expect(state.skipped).toBe(false);
    expect(state.step).toBe(3);
    expect(state.nextRoute).toBe('/admin/get-started');
    expect(state.draft.rentalModels).toEqual(['selfDrive']);
    expect(state.branch?.name).toBe('Main Hub');
    expect(state.business?.companyName).toBe('Sunrise Rentals');
  });

  it('routes a completed paid tenant to the dashboard and a pending-payment tenant to billing', async () => {
    const active = buildService({ tenant: { onboardingCompleted: true, status: 'active', setupSplashSeenAt: new Date() } });
    expect((await active.svc.getState(user)).nextRoute).toBe('/admin/dashboard');
    const pending = buildService({ tenant: { onboardingCompleted: true, status: 'trial_pending_payment' } });
    expect((await pending.svc.getState(user)).nextRoute).toBe('/admin/saas-billing');
  });

  it('saves drafts and skip state; splash-seen is recorded once', async () => {
    const { svc, state } = buildService();
    await svc.saveDraft(user, { step: 2, data: { rentalModels: ['selfDrive'] } });
    expect(state.tenant.onboardingStep).toBe(2);
    expect(state.tenant.onboardingDraft.rentalModels).toEqual(['selfDrive']);
    await svc.skip(user);
    expect(state.tenant.onboardingSkipped).toBe(true);
    const splash = await svc.markSplashSeen(user);
    expect(splash.success).toBe(true);
    expect(state.tenant.setupSplashSeenAt).toBeInstanceOf(Date);
  });

  it('completes setup end to end: settings, hub, vehicles, packages and team invite', async () => {
    const { svc, state, mocks, createdVehicles, createdPackages } = buildService();
    const result: any = await svc.complete(user, validPayload());

    expect(result.success).toBe(true);
    expect(result.summary.vehiclesCreated).toBe(1);
    expect(result.summary.packagesCreated).toBe(1);
    expect(result.summary.teamInvites).toHaveLength(1);
    expect(result.summary.teamInvites[0].email).toBe('priya@sunrise.test');
    expect(result.state.completed).toBe(true);
    expect(result.state.nextRoute).toBe('/admin/dashboard');

    expect(state.tenant.onboardingCompleted).toBe(true);
    expect(state.tenant.onboardingCompletedAt).toBeInstanceOf(Date);
    expect(state.tenant.onboardingDraft).toEqual({});

    const settingsPatch = mocks.settings.findOneAndUpdate.mock.calls[0][1].$set;
    expect(settingsPatch.companyName).toBe('Sunrise Car Rentals');
    expect(settingsPatch.rentalModels).toEqual(['selfDrive', 'chauffeur']);
    expect(settingsPatch.bookingRules).toEqual(expect.objectContaining({
      turnaroundMinutes: 15,
      minRentalHours: 4,
      maxRentalDays: 30,
      securityDeposit: 3000,
      extraKmRate: 15,
      lateFee: 500,
      fuelPolicy: 'Same to Same',
    }));
    expect(settingsPatch.paymentSettings.acceptedPaymentMethods).toEqual(['Cash', 'UPI']);
    expect(settingsPatch.enabledAssetClasses).toEqual(['car']);

    expect(state.branch.code).toBe('HYD-01');
    expect(createdVehicles[0]).toEqual(expect.objectContaining({
      registrationNumber: 'TS09AB1234',
      assetClass: 'car',
      model: 'Honda City',
      branchId: 'b1',
    }));
    expect(mocks.quotas.assertCanAdd).toHaveBeenCalledWith('c1', 'vehicle');
    expect(createdPackages[0]).toEqual(expect.objectContaining({
      name: 'Sedan 8H / 80KM',
      basePrice: 2499,
      branchId: 'b1',
    }));
    expect(mocks.usersService.create).toHaveBeenCalledTimes(1);
    expect(mocks.roles.findOne).toHaveBeenCalled();
    expect(mocks.auditLog.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'onboarding.completed' }));

    // P2: structured service offerings are derived from legacy rentalModels
    // and every starter package records its rental model.
    expect(createdVehicles[0]).toEqual(expect.objectContaining({ attrs: { transmission: 'Automatic', ac: true } }));
    expect(createdPackages[0]).toEqual(expect.objectContaining({ rentalModel: 'selfDrive', tripType: 'Local Rental (Hourly)' }));
    expect(mocks.serviceOfferings.saveAll).toHaveBeenCalledTimes(1);
    const offeringCall = mocks.serviceOfferings.saveAll.mock.calls[0][1].offerings;
    expect(offeringCall).toHaveLength(10);
    expect(offeringCall.find((o: any) => o.rentalModel === 'selfDrive')).toEqual(expect.objectContaining({
      enabled: true,
      assetClasses: ['car'],
      tripTypes: ['local-hourly', 'local-package', 'one-way', 'daily', 'weekly'],
      defaults: expect.objectContaining({ rateUnit: 'day', minUnits: 1, deposit: 5000, driverPerDay: 0 }),
    }));
    expect(offeringCall.find((o: any) => o.rentalModel === 'chauffeur')).toEqual(expect.objectContaining({
      enabled: true,
      defaults: expect.objectContaining({ driverIncluded: true, driverPerDay: 700 }),
    }));
    expect(offeringCall.find((o: any) => o.rentalModel === 'wedding').enabled).toBe(false);
    expect(result.summary.rentalModels).toEqual(['selfDrive', 'chauffeur']);
    expect(result.summary.offerings).toEqual({ total: 10, enabled: 2, enabledModels: ['selfDrive', 'chauffeur'] });
  });

  it('is idempotent after completion and does not recreate data', async () => {
    const { svc, mocks } = buildService({ tenant: { onboardingCompleted: true } });
    const result: any = await svc.complete(user, validPayload());
    expect(result.alreadyCompleted).toBe(true);
    expect(mocks.settings.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mocks.vehicles.create).not.toHaveBeenCalled();
    expect(mocks.packages.create).not.toHaveBeenCalled();
  });

  it('skips already-existing vehicles and packages on retry', async () => {
    const { svc, mocks } = buildService({ existingPackageNames: ['sedan 8h / 80km'] });
    mocks.vehicles.findOne.mockImplementation(() => thenableWithLean({ _id: 'v-existing', registrationNumber: 'TS09AB1234' }));
    const result: any = await svc.complete(user, validPayload());
    expect(result.summary.vehiclesCreated).toBe(0);
    expect(result.summary.vehiclesExisting).toBe(1);
    expect(result.summary.packagesCreated).toBe(0);
    expect(result.summary.packagesExisting).toBe(1);
    expect(mocks.vehicles.create).not.toHaveBeenCalled();
    expect(mocks.packages.create).not.toHaveBeenCalled();
  });

  it('rejects invalid business details before writing anything', async () => {
    const { svc, mocks } = buildService();
    const payload = validPayload();
    payload.business.gstin = 'NOT-A-GSTIN';
    await expect(svc.complete(user, payload)).rejects.toBeInstanceOf(BadRequestException);
    expect(mocks.settings.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mocks.vehicles.create).not.toHaveBeenCalled();
    expect(mocks.roles.findOne).not.toHaveBeenCalled();
  });

  it('requires at least one vehicle type and supports skipping team/draft resets', async () => {
    const { svc, mocks } = buildService();
    const payload = validPayload();
    payload.enabledAssetClasses = [];
    await expect(svc.complete(user, payload)).rejects.toThrow(/at least one vehicle type/i);
    expect(mocks.settings.findOneAndUpdate).not.toHaveBeenCalled();

    const noTeam = buildService();
    const result: any = await noTeam.svc.complete(user, { ...validPayload(), team: [] });
    expect(result.summary.teamInvites).toEqual([]);
    expect(noTeam.mocks.usersService.create).not.toHaveBeenCalled();
  });

  it('persists structured service offerings and package rental models from the wizard payload', async () => {
    const { svc, mocks, createdPackages } = buildService();
    const payload: any = validPayload();
    payload.rentalModels = ['selfDrive'];
    payload.offerings = [
      {
        rentalModel: 'selfDrive',
        enabled: true,
        assetClasses: ['car'],
        tripTypes: ['local-hourly', 'daily'],
        defaults: { rateUnit: 'day', deposit: 4500, includedKm: 300, driverIncluded: false },
      },
      { rentalModel: 'chauffeur', enabled: false, assetClasses: [], tripTypes: [] },
    ];
    payload.packages = [
      {
        name: 'Sedan 8H / 80KM', vehicleCategory: 'Sedan', assetClass: 'car', rentalModel: 'selfDrive',
        tripType: 'Local Rental (Hourly)', hours: 8, km: 80, basePrice: 2499, extraKmRate: 18, extraHourRate: 250,
        driverAllowance: 0, driverPerDay: 0,
      },
    ];

    const result: any = await svc.complete(user, payload);
    expect(result.success).toBe(true);
    const callOfferings = mocks.serviceOfferings.saveAll.mock.calls[0][1].offerings;
    expect(callOfferings).toHaveLength(10);
    const selfDrive = callOfferings.find((o: any) => o.rentalModel === 'selfDrive');
    expect(selfDrive).toEqual({
      rentalModel: 'selfDrive',
      enabled: true,
      assetClasses: ['car'],
      tripTypes: ['local-hourly', 'daily'],
      defaults: { rateUnit: 'day', deposit: 4500, includedKm: 300, driverIncluded: false },
    });
    // absent structured entries are derived from the final rental model selection
    expect(callOfferings.find((o: any) => o.rentalModel === 'outstation')).toEqual(expect.objectContaining({
      enabled: false,
      assetClasses: ['car'],
      tripTypes: ['outstation-oneway', 'outstation-roundtrip'],
      defaults: expect.objectContaining({ rateUnit: 'day', driverIncluded: true, driverPerDay: 700 }),
    }));
    expect(createdPackages[0]).toEqual(expect.objectContaining({ name: 'Sedan 8H / 80KM', rentalModel: 'selfDrive' }));
    expect(result.summary.rentalModels).toEqual(['selfDrive']);
    expect(result.summary.offerings).toEqual({ total: 10, enabled: 1, enabledModels: ['selfDrive'] });
    const settingsPatch = mocks.settings.findOneAndUpdate.mock.calls[0][1].$set;
    expect(settingsPatch.rentalModels).toEqual(['selfDrive']);
  });

  it('normalises package trip types to legacy wire labels and infers the rental model when omitted', async () => {
    const { svc, createdPackages } = buildService({ settingsDoc: { companyName: 'Sunrise Rentals', enabledAssetClasses: ['car', 'tempo'], rentalModels: ['outstation'] } });
    const payload: any = validPayload();
    delete payload.rentalModels;
    delete payload.offerings;
    payload.packages = [
      {
        name: 'Sedan Outstation One Way', vehicleCategory: 'Sedan', assetClass: 'car',
        tripType: 'outstation-oneway', hours: 8, km: 250, basePrice: 4999, extraKmRate: 20, extraHourRate: 300,
      },
    ];
    await svc.complete(user, payload);
    expect(createdPackages[0]).toEqual(expect.objectContaining({
      rentalModel: 'outstation',
      tripType: 'Outstation One Way',
    }));
  });

  it('validates structured offerings before writing onboarding data', async () => {
    const { svc, mocks } = buildService();
    const unknown = validPayload();
    (unknown as any).offerings = [{ rentalModel: 'spaceship', enabled: true }];
    await expect(svc.complete(user, unknown)).rejects.toThrow(/Unknown rental model 'spaceship'/);

    const duplicate = validPayload();
    (duplicate as any).offerings = [
      { rentalModel: 'selfDrive', enabled: true },
      { rentalModel: 'self-drive', enabled: true },
    ];
    await expect(svc.complete(user, duplicate)).rejects.toThrow(/Duplicate offering/);

    const allDisabled = validPayload();
    (allDisabled as any).offerings = RENTAL_MODELS.map((model) => ({
      rentalModel: model.code, enabled: false, assetClasses: ['car'], tripTypes: ['daily'],
    }));
    await expect(svc.complete(user, allDisabled)).rejects.toThrow(/Enable at least one service/);

    expect(mocks.settings.findOneAndUpdate).not.toHaveBeenCalled();
    expect(mocks.serviceOfferings.saveAll).not.toHaveBeenCalled();
    expect(mocks.vehicles.create).not.toHaveBeenCalled();
  });

  it('persists quick-add vehicle papers and flags vehicles whose papers are incomplete', async () => {
    const { svc, createdVehicles } = buildService();
    const payload: any = validPayload();
    const future = new Date(Date.now() + 365 * 86400000);
    payload.vehicles = [
      {
        registrationNumber: 'TS09PAPER1', assetClass: 'car', model: 'Honda City',
        compliance: {
          rc: { number: 'RC-001', validTo: future.toISOString() },
          insurance: { number: 'INS-001', validTo: future.toISOString() },
          puc: { number: 'PUC-001', validTo: future.toISOString() },
        },
      },
      { registrationNumber: 'TS09NOPAPER', assetClass: 'car', model: 'Swift' },
    ];

    const result: any = await svc.complete(user, payload);

    expect(result.summary.vehiclesCreated).toBe(2);
    expect(result.summary.vehiclesMissingPapers).toBe(1);
    expect(createdVehicles[0].compliance).toEqual(expect.objectContaining({
      rc: expect.objectContaining({ number: 'RC-001', validTo: expect.any(Date) }),
      insurance: expect.objectContaining({ number: 'INS-001', validTo: expect.any(Date) }),
      puc: expect.objectContaining({ number: 'PUC-001', validTo: expect.any(Date) }),
    }));
    expect(createdVehicles[1].compliance).toBeUndefined();
    expect(result.state.checklist).toEqual(expect.objectContaining({
      papersIncomplete: true,
      vehiclesMissingPapers: 1,
    }));
    expect(result.state.counts.vehiclesMissingPapers).toBe(1);
  });

  it('rejects partially filled or already-expired paper rows before creating the vehicle', async () => {
    const { svc, mocks } = buildService();
    const missingExpiry: any = validPayload();
    missingExpiry.vehicles = [{ registrationNumber: 'TS09HALF1', assetClass: 'car', compliance: { rc: { number: 'RC-ONLY' } } }];
    await expect(svc.complete(user, missingExpiry)).rejects.toThrow(/both the RC document number and expiry date/i);

    const expired: any = validPayload();
    expired.vehicles = [{
      registrationNumber: 'TS09OLD1', assetClass: 'car',
      compliance: { insurance: { number: 'INS-OLD', validTo: '2020-01-01' } },
    }];
    await expect(svc.complete(user, expired)).rejects.toThrow(/Insurance expiry date must be in the future/i);
    expect(mocks.vehicles.create).not.toHaveBeenCalled();
  });

  it('exposes papersIncomplete from stored compliance and legacy documents', async () => {
    const future = new Date(Date.now() + 365 * 86400000).toISOString();
    const complete = buildService({
      vehicleRows: [
        {
          assetClass: 'car',
          compliance: {
            rc: { number: 'RC-1', validTo: future },
            insurance: { number: 'INS-1', validTo: future },
            puc: { number: 'PUC-1', validTo: future },
          },
        },
        {
          assetClass: 'car',
          documents: [
            { type: 'Registration Certificate (RC)' },
            { type: 'Insurance' },
            { type: 'Pollution Certificate (PUC)' },
          ],
        },
      ],
    });
    const completeState = await complete.svc.getState(user);
    expect(completeState.checklist.papersIncomplete).toBe(false);
    expect(completeState.checklist.vehiclesMissingPapers).toBe(0);

    const incomplete = buildService({
      vehicleRows: [
        { assetClass: 'car', compliance: {} },
        { assetClass: 'car', compliance: { rc: { number: 'RC-1', validTo: future } } },
      ],
    });
    const incompleteState = await incomplete.svc.getState(user);
    expect(incompleteState.checklist.papersIncomplete).toBe(true);
    expect(incompleteState.checklist.vehiclesMissingPapers).toBe(2);
    expect(incompleteState.counts.vehiclesMissingPapers).toBe(2);
  });
});
