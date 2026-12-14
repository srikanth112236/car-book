import { BranchConfigService } from './branch-config.service';

function lean<T>(value: T) {
  return { lean: async () => value };
}

function makeService(opts: {
  branches: Record<string, any>;
  configs?: Record<string, any>;
  company?: any;
}) {
  const configs = { ...(opts.configs ?? {}) };
  const branchesModel: any = {
    findOne: (q: any) => lean(opts.branches[String(q._id)] ?? null),
  };
  const settingsModel: any = {
    findOne: () => lean(opts.company ?? {}),
  };
  const configsModel: any = {
    findOne: (q: any) => lean(configs[String(q.branchId)] ?? null),
  };
  const audit: any = { write: async () => undefined };
  const svc = new BranchConfigService(configsModel, branchesModel, settingsModel, audit);
  return { svc, configs };
}

describe('BranchConfigService inheritance', () => {
  it('resolves workspace defaults, parent branch overrides and child overrides', async () => {
    const { svc } = makeService({
      branches: {
        root: { _id: 'root', companyId: 'c1', name: 'Root', code: 'R', timezone: 'Asia/Kolkata' },
        child: {
          _id: 'child',
          companyId: 'c1',
          name: 'Child',
          code: 'C',
          timezone: 'Asia/Kolkata',
          parentBranchId: 'root',
        },
      },
      company: { taxRate: 18, companyName: 'Workspace', timezone: 'Asia/Kolkata' },
      configs: {
        root: { companyId: 'c1', branchId: 'root', taxRate: 5, invoicePrefix: 'ROOT' },
        child: { companyId: 'c1', branchId: 'child', invoicePrefix: 'CHILD' },
      },
    });

    const resolved = await svc.resolve('c1', 'child');
    expect(resolved.effective.taxRate).toBe(5);
    expect(resolved.sources.taxRate).toBe('branch:root');
    expect(resolved.effective.invoicePrefix).toBe('CHILD');
    expect(resolved.sources.invoicePrefix).toBe('branch:child');
    expect(resolved.inheritedFrom.map((b: any) => b.branchName)).toEqual(['Root', 'Child']);
  });

  it('uses workspace tax when no branch override exists and invalidates cache', async () => {
    const { svc, configs } = makeService({
      branches: { b1: { _id: 'b1', companyId: 'c1', name: 'B1', code: 'B1' } },
      company: { taxRate: 12, companyName: 'Workspace' },
      configs: {},
    });

    const first = await svc.resolve('c1', 'b1');
    expect(first.effective.taxRate).toBe(12);
    expect(first.sources.taxRate).toBe('workspace');

    configs.b1 = { branchId: 'b1', taxRate: 0 };
    const cached = await svc.resolve('c1', 'b1');
    expect(cached.effective.taxRate).toBe(12);

    svc.invalidate('c1', 'b1');
    const fresh = await svc.resolve('c1', 'b1');
    expect(fresh.effective.taxRate).toBe(0);
    expect(fresh.sources.taxRate).toBe('branch:b1');
  });

  it('falls back to 18% when the workspace tax rate is unset', async () => {
    const { svc } = makeService({
      branches: { b1: { _id: 'b1', companyId: 'c1', name: 'B1' } },
      company: {},
    });
    const resolved = await svc.resolve('c1', 'b1');
    expect(resolved.effective.taxRate).toBe(18);
    expect(resolved.sources.taxRate).toBe('default');
  });
});
