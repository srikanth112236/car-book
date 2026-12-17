import { FleetComplianceService } from './fleet-compliance.service';

function makeService(
  requiredCompliance: string[],
  spies?: { registryGet?: any; templateFind?: any; branchResolve?: any },
) {
  const registry: any = {
    get: spies?.registryGet ?? (async () => ({ requiredCompliance })),
  };
  const branchConfig: any = {
    resolve:
      spies?.branchResolve ??
      (async () => ({
        effective: {
          enforceCarCompliance: true,
          enforceNonCarCompliance: true,
        },
      })),
  };
  const templates: any = {
    findOne: spies?.templateFind ?? (() => ({ lean: async () => null })),
  };
  return new FleetComplianceService(
    {} as any,
    {} as any,
    templates,
    { find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }), create: async () => ({}) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    registry,
    branchConfig,
    { write: async () => undefined, verifyChain: async () => ({ valid: true, checked: 0 }) } as any,
  );
}

function days(n: number) {
  return new Date(Date.now() + n * 86400000).toISOString();
}

describe('FleetComplianceService', () => {
  it('blocks a bus missing required documents', async () => {
    const svc = makeService(['rc', 'insurance', 'puc', 'fitness', 'permit_contract']);
    const result = await svc.evaluateVehicle('c1', {
      assetClass: 'bus',
      registrationNumber: 'KA01BUS1',
      compliance: {},
    });
    expect(result.allowed).toBe(false);
    expect(result.missing).toContain('insurance');
    expect(result.missing).toContain('permit_contract');
  });

  it('blocks an expired insurance and permits', async () => {
    const svc = makeService(['insurance', 'permit_contract']);
    const result = await svc.evaluateVehicle('c1', {
      assetClass: 'bus',
      registrationNumber: 'KA01BUS2',
      compliance: {
        insurance: { validTo: days(-1) },
        permits: [{ type: 'contract', validTo: days(120) }],
      },
    });
    expect(result.allowed).toBe(false);
    expect(result.expired).toContain('insurance');
    expect(result.missing).toEqual([]);
  });

  it('marks a document expiring within 30 days but still allows', async () => {
    const svc = makeService(['insurance']);
    const result = await svc.evaluateVehicle('c1', {
      assetClass: 'bus',
      registrationNumber: 'KA01BUS3',
      compliance: { insurance: { validTo: days(10) } },
    });
    expect(result.allowed).toBe(true);
    expect(result.expiring).toContain('insurance');
  });

  it('enforces cars by default and blocks a legacy car with no documents', async () => {
    const svc = makeService(['rc', 'insurance', 'puc']);
    const result = await svc.evaluateVehicle('c1', {
      assetClass: 'car',
      registrationNumber: 'TS09CAR1',
      compliance: {},
    });
    expect(result.enforced).toBe(true);
    expect(result.allowed).toBe(false);
  });

  it('enforces cars by default even when partially compliant', async () => {
    const svc = makeService(['rc', 'insurance', 'puc']);
    const result = await svc.evaluateVehicle('c1', {
      assetClass: 'car',
      registrationNumber: 'TS09CAR2',
      compliance: { rc: { validTo: days(200) } },
    });
    expect(result.enforced).toBe(true);
    expect(result.allowed).toBe(false);
  });

  it('enforces cars when FLEET_ENFORCE_COMPLIANCE=true', async () => {
    const previous = process.env.FLEET_ENFORCE_COMPLIANCE;
    process.env.FLEET_ENFORCE_COMPLIANCE = 'true';
    try {
      const svc = makeService(['rc', 'insurance', 'puc']);
      const result = await svc.evaluateVehicle('c1', {
        assetClass: 'car',
        registrationNumber: 'TS09CAR2',
        compliance: { rc: { validTo: days(200) } },
      });
      expect(result.enforced).toBe(true);
      expect(result.allowed).toBe(false);
      expect(result.missing).toContain('insurance');
    } finally {
      if (previous === undefined) delete process.env.FLEET_ENFORCE_COMPLIANCE;
      else process.env.FLEET_ENFORCE_COMPLIANCE = previous;
    }
  });

  it('memoizes class, template and config lookups across a concurrent batch', async () => {
    const registryGet = jest.fn(async () => ({ requiredCompliance: ['insurance'] }));
    const templateFind = jest.fn(() => ({ lean: async () => null }));
    const branchResolve = jest.fn(async () => ({
      effective: { enforceCarCompliance: true, enforceNonCarCompliance: true },
    }));
    const svc = makeService([], { registryGet, templateFind, branchResolve });
    const cache = new Map<string, any>();
    const vehicles = Array.from({ length: 25 }, (_, i) => ({
      _id: `v${i}`,
      assetClass: 'car',
      branchId: 'branch-1',
      registrationNumber: `KA01CAR${i}`,
      compliance: { insurance: { validTo: days(200) } },
    }));

    // Reports evaluate the whole fleet with Promise.all; all 25 rows must
    // share one class lookup, one template lookup and one config lookup.
    const results = await Promise.all(
      vehicles.map((vehicle) => svc.evaluateVehicle('c1', vehicle, cache)),
    );

    expect(results.every((r) => r.allowed)).toBe(true);
    expect(registryGet).toHaveBeenCalledTimes(1);
    expect(templateFind.mock.calls.length).toBeLessThanOrEqual(2);
    expect(branchResolve).toHaveBeenCalledTimes(1);
  });

  it('names each missing paper and points to the fix location when dispatch is blocked', async () => {
    const svc = makeService(['rc', 'insurance', 'puc']);
    let error: any;
    try {
      await svc.assertVehicleDispatchable('c1', {
        _id: 'veh-1',
        assetClass: 'car',
        registrationNumber: 'TS09CUST1',
        compliance: {},
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeDefined();
    const response = typeof error?.getResponse === 'function' ? error.getResponse() : error?.response;
    expect(response.code).toBe('COMPLIANCE_BLOCKED');
    expect(response.message).toContain('Asset TS09CUST1 is blocked by compliance');
    expect(response.message).toContain('Registration certificate (rc)');
    expect(response.message).toContain('Insurance (insurance)');
    expect(response.message).toContain('Pollution certificate (puc)');
    expect(response.message).toContain('Fleet → vehicle → Legal status');
    expect(response.missing).toEqual(['rc', 'insurance', 'puc']);
    expect(response.vehicleId).toBe('veh-1');
  });

  it('does not throw when every required paper is valid', async () => {
    const svc = makeService(['rc', 'insurance', 'puc']);
    await expect(
      svc.assertVehicleDispatchable('c1', {
        _id: 'veh-2',
        assetClass: 'car',
        registrationNumber: 'TS09GOOD1',
        compliance: {
          rc: { validTo: days(200) },
          insurance: { validTo: days(200) },
          puc: { validTo: days(200) },
        },
      }),
    ).resolves.toBeUndefined();
  });
});

describe('Operator qualification', () => {
  const svc = makeService([]);

  it('allows an HMV driver on a bus with a valid badge', () => {
    const result = svc.evaluateDriver('bus', {
      licenseClass: 'HMV',
      licenseExpiry: days(300),
      badgeExpiry: days(100),
    });
    expect(result.allowed).toBe(true);
  });

  it('blocks a bus without a badge or HMV licence', () => {
    const result = svc.evaluateDriver('bus', { licenseClass: 'LMV', licenseExpiry: days(300) });
    expect(result.allowed).toBe(false);
    expect(result.reasons.join(' ')).toContain('HMV');
    expect(result.reasons.join(' ')).toContain('badge');
  });

  it('requires MCWG for bikes', () => {
    expect(svc.evaluateDriver('bike', { licenseClass: 'MCWG' }).allowed).toBe(true);
    expect(svc.evaluateDriver('bike', { licenseClass: 'LMV' }).allowed).toBe(false);
  });

  it('requires a valid operator certification for JCB', () => {
    expect(
      svc.evaluateDriver('jcb', {
        operatorCertifications: [{ type: 'JCB Operator', validTo: days(50) }],
      }).allowed,
    ).toBe(true);
    expect(
      svc.evaluateDriver('jcb', {
        operatorCertifications: [{ type: 'JCB Operator', validTo: days(-1) }],
      }).allowed,
    ).toBe(false);
  });

  it('blocks expired licence and medical', () => {
    const result = svc.evaluateDriver('car', {
      licenseClass: 'LMV',
      licenseExpiry: days(-2),
      medicalExpiry: days(-1),
    });
    expect(result.allowed).toBe(false);
    expect(result.reasons.join(' ')).toContain('licence expired');
  });

  it('blocks a driver not qualified for the selected class', () => {
    const result = svc.evaluateDriver('bus', {
      licenseClass: 'HMV',
      badgeExpiry: days(100),
      assetClasses: ['car'],
    });
    expect(result.allowed).toBe(false);
    expect(result.reasons.join(' ')).toContain('not qualified for bus');
  });

  it('matches seeded licence patterns against descriptive licence text', () => {
    const service = makeService([]);
    (service as any).ruleCache.set('comp1:b1:car', {
      companyId: 'comp1',
      branchId: 'b1',
      assetClass: 'car',
      licencePatterns: ['LMV', 'HMV'],
      requiredCertifications: [],
      active: true,
    });
    const driver = { companyId: 'comp1', branchId: 'b1', licenseExpiry: days(300) };

    expect(
      service.evaluateDriver('car', { ...driver, licenseType: 'Commercial Light & Heavy Vehicle' }).allowed,
    ).toBe(true);
    expect(
      service.evaluateDriver('car', { ...driver, licenseType: 'Light Motor Vehicle' }).allowed,
    ).toBe(true);
    expect(service.evaluateDriver('car', { ...driver, licenseType: 'MCWG' }).allowed).toBe(false);
  });
});
