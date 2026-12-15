import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrivacyService } from './privacy.service';

function chain(value: any) {
  const query: any = {
    sort: () => query,
    limit: () => query,
    select: () => query,
    lean: async () => value,
  };
  return query;
}

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(PrivacyService.prototype);
  Object.assign(svc, {
    requests: {
      find: jest.fn(() => chain([])),
      aggregate: jest.fn(async () => []),
      countDocuments: jest.fn(async () => 0),
      findOne: jest.fn(),
      create: jest.fn(),
    },
    retentionRuns: { create: jest.fn(async (row: any) => row), find: jest.fn(() => chain([])) },
    retentionPolicies: {
      findOne: jest.fn(() => chain(null)),
      findOneAndUpdate: jest.fn(async () => ({ _id: 'p1' })),
      updateOne: jest.fn(async () => ({ modifiedCount: 1 })),
    },
    customers: { find: jest.fn(() => chain([])), findOne: jest.fn() },
    uploads: {
      find: jest.fn(() => chain([])),
      countDocuments: jest.fn(async () => 0),
      deleteOne: jest.fn(async () => ({ deletedCount: 1 })),
    },
    storage: { deleteFile: jest.fn(async () => undefined) },
    auditLog: { write: jest.fn(async () => undefined) },
    ...overrides,
  });
  return svc;
}

const user = {
  sub: 'u1',
  email: 'admin@example.com',
  companyId: 'comp1',
  branchIds: [],
  allBranches: true,
  role: 'TENANT_ADMIN',
  isTenantAdmin: true,
  permissions: ['settings.manage'],
  roleIds: [],
} as any;

describe('PrivacyService', () => {
  it('summarises statuses, overdue requests, legal holds and retention due', async () => {
    const svc = service();
    svc.requests.aggregate = jest.fn(async () => [
      { _id: 'pending', count: 2 },
      { _id: 'in_progress', count: 1 },
      { _id: 'completed', count: 3 },
    ]);
    svc.requests.countDocuments = jest
      .fn()
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1);
    svc.uploads.countDocuments = jest.fn(async () => 4);
    const result = await svc.summary(user);
    expect(result).toMatchObject({
      total: 6,
      pending: 2,
      inProgress: 1,
      completed: 3,
      overdue: 1,
      legalHold: 1,
      retentionDue: 4,
    });
  });

  it('anonymises a customer on erasure execution and records the audit', async () => {
    const customer: any = {
      _id: 'c1',
      name: 'Real Name',
      phone: '9999999999',
      email: 'real@example.com',
      address: 'Address',
      notes: 'note',
      savedKyc: { pan: 'x' },
      savedAddresses: [{ line: 'x' }],
      corporateGst: { gstin: 'x' },
      emergencyContact: { name: 'x' },
      preferences: { emailNotify: false },
      status: 'active',
      save: jest.fn(async () => undefined),
    };
    const request: any = {
      _id: 'r1',
      companyId: 'comp1',
      customerId: 'c1',
      type: 'erasure',
      status: 'pending',
      audit: [],
      save: jest.fn(async () => undefined),
    };
    const svc = service();
    svc.requests.findOne = jest.fn(async () => request);
    svc.customers.findOne = jest.fn(async () => customer);
    const result = await svc.execute(user, 'r1');
    expect(result.status).toBe('completed');
    expect(customer.name).toBe('Deleted customer');
    expect(customer.status).toBe('deleted');
    expect(customer.email).toBeUndefined();
    expect(customer.savedKyc).toBeUndefined();
    expect(customer.savedAddresses).toEqual([]);
    expect(customer.save).toHaveBeenCalled();
    expect(svc.auditLog.write).toHaveBeenCalled();
  });

  it('refuses execution while a legal hold is active', async () => {
    const svc = service();
    svc.requests.findOne = jest.fn(async () => ({
      _id: 'r1',
      legalHold: true,
      status: 'pending',
      type: 'erasure',
    }));
    await expect(svc.execute(user, 'r1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('groups retention candidates and excludes legal-hold media', async () => {
    const svc = service();
    svc.uploads.find = jest.fn(() =>
      chain([
        { purpose: 'kyc', size: 100, legalHold: false },
        { purpose: 'kyc', size: 50, legalHold: true },
        { purpose: 'contract', size: 200, legalHold: false },
      ]),
    );
    const preview = await svc.retentionPreview(user);
    expect(preview.total).toBe(2);
    expect(preview.bytes).toBe(300);
    expect(preview.legalHoldSkipped).toBe(1);
    const kyc = preview.categories.find((row: any) => row.category === 'kyc');
    expect(kyc).toMatchObject({ count: 1, bytes: 100, legalHoldSkipped: 1 });
  });

  it('records a dry run and reports that owner approval is still required', async () => {
    const svc = service();
    svc.retentionPreview = jest.fn(async () => ({
      total: 2,
      bytes: 300,
      legalHoldSkipped: 1,
      categories: [],
    }));
    const result = await svc.runRetention(user, {});
    expect(result.deleted).toBe(0);
    expect(result.deletionRequiresOwnerApproval).toBe(true);
    expect(svc.retentionRuns.create).toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: true, total: 2, legalHoldSkipped: 1, deleted: 0 }),
    );
  });

  it('refuses destructive retention without an active owner sign-off', async () => {
    const svc = service();
    await expect(svc.runRetention(user, { dryRun: false })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(svc.uploads.deleteOne).not.toHaveBeenCalled();
  });

  it('deletes only expired, non-legal-hold media after owner sign-off', async () => {
    const svc = service();
    svc.retentionPolicies.findOne = jest.fn(() =>
      chain({
        destructiveDeletionApproved: true,
        approvedBy: 'owner@example.com',
        expiresAt: new Date(Date.now() + 86400000),
      }),
    );
    svc.retentionPreview = jest.fn(async () => ({
      total: 2,
      bytes: 300,
      legalHoldSkipped: 1,
      categories: [],
    }));
    svc.uploads.find = jest.fn(() =>
      chain([
        { _id: 'u1', fileRef: 'private/a.png', size: 100 },
        { _id: 'u2', fileRef: 'private/b.pdf', size: 200 },
      ]),
    );
    const result = await svc.runRetention(user, { dryRun: false, notes: 'owner approved' });
    expect(result.deleted).toBe(2);
    expect(result.deletionRequiresOwnerApproval).toBe(false);
    expect(svc.storage.deleteFile).toHaveBeenCalledTimes(2);
    expect(svc.uploads.deleteOne).toHaveBeenCalledWith(
      expect.objectContaining({ legalHold: { $ne: true } }),
    );
    expect(svc.retentionRuns.create).toHaveBeenCalledWith(
      expect.objectContaining({
        dryRun: false,
        deleted: 2,
        bytes: 300,
        approvedBy: 'owner@example.com',
        remaining: 0,
      }),
    );
    expect(svc.retentionPolicies.updateOne).toHaveBeenCalled();
    expect(svc.auditLog.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'privacy.retention.executed' }),
    );
  });

  it('requires a tenant administrator to sign off or revoke deletion', async () => {
    const svc = service();
    const staff = { ...user, isTenantAdmin: false, role: 'STAFF' };
    await expect(
      svc.approveRetentionDeletion(staff, { confirmation: 'DELETE' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.revokeRetentionDeletion(staff)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('records approval expiry and audit on owner sign-off', async () => {
    const svc = service();
    svc.retentionPolicies.findOne = jest.fn(() =>
      chain({
        destructiveDeletionApproved: true,
        approvedBy: user.email,
        expiresAt: new Date(Date.now() + 86400000),
      }),
    );
    const policy = await svc.approveRetentionDeletion(user, {
      confirmation: 'DELETE',
      notes: 'DPO sign-off',
    });
    expect(policy.destructiveDeletionApproved).toBe(true);
    expect(policy.deletionRequiresOwnerApproval).toBe(false);
    const [[, updateArgs]] = svc.retentionPolicies.findOneAndUpdate.mock.calls;
    expect(updateArgs.$set.approvalNote).toBe('DPO sign-off');
    expect(updateArgs.$set.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(svc.auditLog.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'privacy.retention.approved' }),
    );
  });
});
