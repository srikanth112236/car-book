import * as bcrypt from 'bcryptjs';
import { BadRequestException } from '@nestjs/common';
import { CrmService } from './crm.service';

type Opts = {
  customer?: any;
  portalUser?: any;
  conflictingUser?: any;
  roleExists?: boolean;
  tenant?: any;
};

function buildCrm(opts: Opts = {}) {
  const calls: { usersUpdate: any[]; customersUpdate: any[]; usersCreate: any[] } = {
    usersUpdate: [],
    customersUpdate: [],
    usersCreate: [],
  };
  const customers: any = {
    findOne: jest.fn(() => ({ lean: async () => opts.customer ?? null })),
    updateOne: jest.fn(async (f: any, u: any) => {
      calls.customersUpdate.push({ f, u });
      return { modifiedCount: 1 };
    }),
  };
  let portalState: any = opts.portalUser ? { ...opts.portalUser } : null;
  const users: any = {
    findOne: jest.fn((filter: any) => {
      const chain: any = {
        select: () => chain,
        lean: async () => {
          // findPortalUser() always queries with role: 'CUSTOMER'.
          if (filter?.role === 'CUSTOMER') return portalState;
          return opts.conflictingUser ?? null;
        },
      };
      return chain;
    }),
    create: jest.fn(async (doc: any) => {
      calls.usersCreate.push(doc);
      portalState = { _id: 'user-new', email: doc.email, phone: doc.phone, status: doc.status, ...doc };
      return portalState;
    }),
    updateOne: jest.fn(async (f: any, u: any) => {
      calls.usersUpdate.push({ f, u });
      if (portalState && String(f?._id) === String(portalState._id)) {
        if (u.$set) Object.assign(portalState, u.$set);
        if (u.$unset) for (const key of Object.keys(u.$unset)) delete portalState[key];
        if (u.$inc) for (const [key, value] of Object.entries(u.$inc)) portalState[key] = Number(portalState[key] || 0) + Number(value);
      }
      return { modifiedCount: 1 };
    }),
    db: {
      collection: jest.fn((name: string) => ({
        findOne: jest.fn(async () => {
          if (name === 'roles') return opts.roleExists === false ? null : { _id: 'role-customer', name: 'Customer' };
          return opts.tenant ?? { slug: 'sunrise-rentals' };
        }),
      })),
    },
  };
  const counters: any = { next: jest.fn() };
  const events: any = { publish: jest.fn() };
  const quotas: any = { assertCanAdd: jest.fn(async () => undefined) };
  const empty: any = {};
  const svc = new CrmService(empty, customers, empty, empty, users, empty, empty, empty, counters, events, quotas);
  return { svc, users, customers, calls };
}

const actor: any = { sub: 'u-admin', companyId: 'comp_1', permissions: ['*'], allBranches: true, branchIds: [], roleIds: [] };
const customer: any = {
  _id: '65f000000000000000000001',
  companyId: 'comp_1',
  branchId: 'br-1',
  name: 'Asha Customer',
  phone: '9876501111',
  email: 'asha@example.com',
  userId: 'u-cust',
};

const future = () => new Date(Date.now() + 5 * 86400000);

describe('CrmService customer portal access (Phase 6)', () => {
  it('reports not_provisioned when the customer has no portal login', async () => {
    const { svc } = buildCrm({ customer, portalUser: null });
    const access: any = await svc.getCustomerPortalAccess(actor, '65f000000000000000000001');
    expect(access).toEqual(expect.objectContaining({
      customerId: '65f000000000000000000001',
      hasLogin: false,
      status: 'not_provisioned',
      userId: null,
      email: 'asha@example.com',
      loginPath: '/customer/login',
    }));
  });

  it('maps invite / temporary password / active / inactive states', async () => {
    const active = buildCrm({
      customer,
      portalUser: { _id: 'u-cust', email: 'asha@example.com', status: 'active', mustChangePassword: false, lastLoginAt: '2026-12-17T00:00:00.000Z' },
    });
    expect((await active.svc.getCustomerPortalAccess(actor, '65f000000000000000000001') as any).status).toBe('active');

    const invited = buildCrm({
      customer,
      portalUser: { _id: 'u-cust', status: 'active', mustChangePassword: true, isTemporaryPassword: true, inviteExpiresAt: future() },
    });
    const invitedView: any = await invited.svc.getCustomerPortalAccess(actor, '65f000000000000000000001');
    expect(invitedView.status).toBe('invite_sent');
    expect(invitedView.invitePending).toBe(true);

    const temp = buildCrm({
      customer,
      portalUser: { _id: 'u-cust', status: 'active', mustChangePassword: true, isTemporaryPassword: true, inviteExpiresAt: null },
    });
    expect((await temp.svc.getCustomerPortalAccess(actor, '65f000000000000000000001') as any).status).toBe('temporary_password');

    const inactive = buildCrm({ customer, portalUser: { _id: 'u-cust', status: 'inactive', mustChangePassword: false } });
    expect((await inactive.svc.getCustomerPortalAccess(actor, '65f000000000000000000001') as any).status).toBe('inactive');
  });

  it('rejects an unknown / malformed customer id', async () => {
    const { svc } = buildCrm({ customer: null });
    await expect(svc.getCustomerPortalAccess(actor, 'not-an-object-id')).rejects.toThrow(/Customer not found/);
    await expect(svc.resendCustomerPortalInvite(actor, 'c-missing')).rejects.toThrow(/Customer not found/);
  });

  it('resend invite issues a fresh hashed token and a workspace-scoped activation link', async () => {
    const { svc, calls } = buildCrm({
      customer,
      portalUser: { _id: 'u-cust', email: 'asha@example.com', status: 'active', mustChangePassword: false },
    });
    const result: any = await svc.resendCustomerPortalInvite(actor, '65f000000000000000000001');
    expect(result.success).toBe(true);
    expect(result.inviteUrl).toMatch(/\/accept-invite\?token=[a-f0-9]{64}&company=sunrise-rentals$/);
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(result.portalAccess.hasLogin).toBe(true);
    const update = calls.usersUpdate.find((row) => row.u?.$set?.inviteTokenHash);
    expect(update).toBeTruthy();
    expect(String(update.u.$set.inviteTokenHash)).toMatch(/^[a-f0-9]{64}$/);
    // The raw token only lives in the URL, never in the stored hash.
    const rawToken = new URL(result.inviteUrl).searchParams.get('token');
    expect(update.u.$set.inviteTokenHash).not.toBe(rawToken);
  });

  it('resend invite provisions a missing portal login and links it to the customer', async () => {
    const { svc, calls } = buildCrm({ customer: { ...customer, userId: undefined }, portalUser: null });
    const result: any = await svc.resendCustomerPortalInvite(actor, '65f000000000000000000001');
    expect(result.success).toBe(true);
    expect(calls.usersCreate).toHaveLength(1);
    const created = calls.usersCreate[0];
    expect(created).toEqual(expect.objectContaining({
      companyId: 'comp_1',
      email: 'asha@example.com',
      role: 'CUSTOMER',
      roleIds: ['role-customer'],
      status: 'active',
      mustChangePassword: true,
      isTemporaryPassword: true,
    }));
    expect(String(created.passwordHash)).toMatch(/^\$2[aby]\$/);
    expect(created.passwordHash).not.toBe('Customer@123456');
    expect(calls.customersUpdate[0].u.$set.userId).toBe('user-new');
    expect(calls.usersUpdate.some((row) => row.u?.$set?.customerId === '65f000000000000000000001')).toBe(true);
    expect(result.portalAccess.status).toBe('invite_sent');
  });

  it('refuses to provision a portal login when a staff user already owns that email', async () => {
    const { svc, calls } = buildCrm({
      customer: { ...customer, userId: undefined },
      portalUser: null,
      conflictingUser: { _id: 'u-staff', role: 'SALES_EXECUTIVE' },
    });
    await expect(svc.resendCustomerPortalInvite(actor, '65f000000000000000000001')).rejects.toBeInstanceOf(BadRequestException);
    expect(calls.usersCreate).toHaveLength(0);
  });

  it('reset temporary password stores a bcrypt hash, revokes sessions and returns the password once', async () => {
    const { svc, calls } = buildCrm({
      customer,
      portalUser: { _id: 'u-cust', email: 'asha@example.com', status: 'active', mustChangePassword: false },
    });
    const result: any = await svc.resetCustomerPortalPassword(actor, '65f000000000000000000001');
    expect(result.success).toBe(true);
    expect(result.tempPassword).toMatch(/^Asha Customer@\d{6}$/);
    expect(result.email).toBe('asha@example.com');
    expect(result.portalAccess.status).toBe('temporary_password');
    const update = calls.usersUpdate.find((row) => row.u?.$set?.passwordHash);
    expect(update).toBeTruthy();
    expect(await bcrypt.compare(result.tempPassword, update.u.$set.passwordHash)).toBe(true);
    expect(update.u.$set).toEqual(expect.objectContaining({
      mustChangePassword: true,
      isTemporaryPassword: true,
      failedLoginAttempts: 0,
      isLocked: false,
    }));
    expect(update.u.$unset).toEqual(expect.objectContaining({ lockedAt: 1, inviteTokenHash: 1, inviteExpiresAt: 1 }));
    expect(update.u.$inc).toEqual({ tokenVersion: 1 });
  });

  it('rejects invite/password actions for an inactive portal login', async () => {
    const { svc } = buildCrm({
      customer,
      portalUser: { _id: 'u-cust', status: 'inactive', mustChangePassword: false },
    });
    await expect(svc.resendCustomerPortalInvite(actor, '65f000000000000000000001')).rejects.toThrow(/inactive/i);
    await expect(svc.resetCustomerPortalPassword(actor, '65f000000000000000000001')).rejects.toThrow(/inactive/i);
  });
});
