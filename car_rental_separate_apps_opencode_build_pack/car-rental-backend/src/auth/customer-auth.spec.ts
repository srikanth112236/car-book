import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { CustomerAuthService } from './customer-auth.service';

function chain(value: any) {
  const obj: any = Promise.resolve(value);
  obj.select = () => obj;
  obj.lean = async () => value;
  return obj;
}

function makeService(options: { configured?: boolean; failSend?: boolean; existingUser?: any; existingCustomer?: any } = {}) {
  const rows: Record<string, any[]> = { users: [], customers: [], outbox: [] };
  let seq = 0;
  const tenant = { companyId: 'comp_a', slug: 'demo', name: 'Demo', status: 'active' };
  const users: any = {
    db: {
      collection: (name: string) => ({
        updateOne: async (filter: any, update: any, opts: any) => {
          const existing = rows.outbox.find((r) => r.email === filter.email);
          if (existing) Object.assign(existing, update.$set);
          else if (opts?.upsert) rows.outbox.push({ ...filter, ...update.$set });
        },
        findOne: async (filter: any) => rows.outbox.find((r) => r.email === filter.email) ?? null,
      }),
    },
    findOne: (filter: any) => {
      if (options.existingUser !== undefined && filter?.companyId === 'comp_a' && filter?.email === 'asha@example.test') {
        return chain(options.existingUser);
      }
      if (filter?.role === 'CUSTOMER') {
        return chain(
          rows.users.find((u) => u.companyId === filter.companyId && u.email === filter.email) ?? null,
        );
      }
      return chain(null);
    },
    create: async (doc: any) => {
      const row = { _id: `u_${++seq}`, ...doc };
      rows.users.push(row);
      return row;
    },
    deleteOne: async (filter: any) => {
      rows.users = rows.users.filter((u) => u._id !== filter._id);
      return { deletedCount: 1 };
    },
    updateOne: async (filter: any, update: any) => {
      const row = rows.users.find((u) => u._id === filter._id);
      if (row && update?.$set) Object.assign(row, update.$set);
      return { matchedCount: row ? 1 : 0 };
    },
  };
  const customers: any = {
    findOne: (filter: any) => {
      if (filter?.companyId === 'comp_a' && (filter.$or || filter.email === 'existing@example.test' || filter.phone === '9000000001')) {
        return chain(options.existingCustomer ?? null);
      }
      return chain(null);
    },
    create: async (doc: any) => {
      const row = { _id: `c_${++seq}`, ...doc };
      rows.customers.push(row);
      return row;
    },
    deleteOne: async (filter: any) => {
      rows.customers = rows.customers.filter((c) => c._id !== filter._id);
      return { deletedCount: 1 };
    },
    updateOne: async (filter: any, update: any) => {
      const row = rows.customers.find((c) => c._id === filter._id);
      if (row && update?.$set) Object.assign(row, update.$set);
      return { matchedCount: row ? 1 : 0 };
    },
  };
  const tenants: any = {
    findOne: (filter: any) =>
      chain(
        (filter?.slug === tenant.slug || filter?.companyId === tenant.companyId) ? tenant : null,
      ),
  };
  const roles: any = { findOne: () => chain({ _id: 'role_customer' }) };
  const counters: any = { next: jest.fn(async () => 'CU-000001') };
  const emailCredentials: any = {
    emailConfigured: jest.fn(async () => options.configured !== false),
    sendCustomerVerificationStrict: jest.fn(async () => {
      if (options.failSend) throw new Error('provider down');
      return { success: true };
    }),
  };
  const service = new CustomerAuthService(users, customers, tenants, roles, counters, emailCredentials);
  return { service, rows, counters, emailCredentials, users };
}

const validDto = {
  fullName: 'Asha Rao',
  email: 'Asha@Example.test',
  phone: '9876543210',
  password: 'Customer#2026',
  termsAccepted: true,
  companySlug: 'demo',
} as const;

describe('customer self-signup + email verification (Phase 2 login-to-book)', () => {
  const originalEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('registers a pending CUSTOMER account linked to a CRM customer and sends a hashed-token verification email', async () => {
    const h = makeService();
    const ack = await h.service.register(validDto as any, { NODE_ENV: 'test' } as any);
    expect(ack).toMatchObject({ success: true, verificationRequired: true });
    expect(ack.message).toMatch(/check your email/i);
    expect(JSON.stringify(ack)).not.toMatch(/token/i);
    expect(h.rows.customers).toHaveLength(1);
    expect(h.rows.customers[0]).toMatchObject({
      companyId: 'comp_a',
      customerNumber: 'CU-000001',
      name: 'Asha Rao',
      phone: '9876543210',
      email: 'asha@example.test',
    });
    expect(h.rows.users).toHaveLength(1);
    const user = h.rows.users[0];
    expect(user).toMatchObject({
      companyId: 'comp_a',
      role: 'CUSTOMER',
      status: 'active',
      emailVerified: false,
      customerId: h.rows.customers[0]._id,
    });
    expect(user.passwordHash).not.toBe(validDto.password);
    expect(user.emailVerificationTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(h.rows.customers[0].userId).toBe(user._id);
    const sent = h.emailCredentials.sendCustomerVerificationStrict.mock.calls[0];
    expect(sent[0]).toBe('asha@example.test');
    expect(sent[1]).toBe('Asha Rao');
    expect(sent[2]).toContain('/verify-email?token=');
    expect(sent[2]).toContain('next=%2Fcustomer%2Flogin');
    const rawToken = sent[2].match(/token=([a-f0-9]+)/)?.[1];
    expect(rawToken).toMatch(/^[a-f0-9]{64}$/);
    expect(user.emailVerificationTokenHash).not.toBe(rawToken);
  });

  it('rejects invalid fields, duplicate accounts and missing terms', async () => {
    const h = makeService();
    for (const bad of [
      { ...validDto, fullName: 'A' },
      { ...validDto, email: 'bad-email' },
      { ...validDto, phone: '12345' },
      { ...validDto, password: 'short' },
      { ...validDto, password: 'allletterspassword' },
      { ...validDto, termsAccepted: false },
    ]) {
      await expect(h.service.register(bad as any, { NODE_ENV: 'test' } as any)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(h.rows.users).toHaveLength(0);
    expect(h.rows.customers).toHaveLength(0);

    const dup = makeService({ existingUser: { _id: 'u_existing' } });
    await expect(dup.service.register(validDto as any, { NODE_ENV: 'test' } as any)).rejects.toBeInstanceOf(ConflictException);
    const dupCust = makeService({ existingCustomer: { _id: 'c_existing' } });
    await expect(dupCust.service.register(validDto as any, { NODE_ENV: 'test' } as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('fails closed in production when no email provider is configured and creates no partial rows', async () => {
    const h = makeService({ configured: false });
    await expect(h.service.register(validDto as any, { NODE_ENV: 'production' } as any)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(h.rows.users).toHaveLength(0);
    expect(h.rows.customers).toHaveLength(0);
    // Explicit company slug is required in production when no env default exists.
    delete process.env.CUSTOMER_SIGNUP_COMPANY_SLUG;
    delete process.env.CUSTOMER_SIGNUP_COMPANY_ID;
  });

  it('compensates created rows when verification email delivery fails', async () => {
    const h = makeService({ configured: true, failSend: true });
    await expect(h.service.register(validDto as any, { NODE_ENV: 'production' } as any)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(h.rows.users).toHaveLength(0);
    expect(h.rows.customers).toHaveLength(0);
  });

  it('writes a dev outbox row outside production, exposes it only via the dev reader, and refuses the reader in production', async () => {
    const h = makeService({ configured: false });
    await h.service.register(validDto as any, { NODE_ENV: 'development' } as any);
    expect(h.emailCredentials.sendCustomerVerificationStrict).not.toHaveBeenCalled();
    expect(h.rows.outbox).toHaveLength(1);
    expect(h.rows.outbox[0]).toMatchObject({ email: 'asha@example.test', purpose: 'customer_verification' });
    const outbox = await h.service.getDevVerification('asha@example.test', { NODE_ENV: 'development' } as any);
    expect(outbox.token).toMatch(/^[a-f0-9]{64}$/);
    expect(outbox.email).toBe('asha@example.test');
    expect(outbox.verificationUrl).toContain(outbox.token);
    await expect(h.service.getDevVerification('missing@example.test', { NODE_ENV: 'development' } as any)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(h.service.getDevVerification('asha@example.test', { NODE_ENV: 'production' } as any)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('resends verification generically and rotates the token for unverified customers only', async () => {
    const h = makeService();
    await h.service.register(validDto as any, { NODE_ENV: 'test' } as any);
    const firstHash = h.rows.users[0].emailVerificationTokenHash;
    const res = await h.service.resendVerification(
      { email: 'asha@example.test', companySlug: 'demo' },
      { NODE_ENV: 'test' } as any,
    );
    expect(res.success).toBe(true);
    expect(h.rows.users[0].emailVerificationTokenHash).not.toBe(firstHash);
    expect(h.emailCredentials.sendCustomerVerificationStrict).toHaveBeenCalledTimes(2);
    const unknown = await h.service.resendVerification(
      { email: 'nobody@example.test', companySlug: 'demo' },
      { NODE_ENV: 'test' } as any,
    );
    expect(unknown.success).toBe(true);
    expect(unknown.message).toMatch(/if an unverified customer account exists/i);
    expect(h.emailCredentials.sendCustomerVerificationStrict).toHaveBeenCalledTimes(2);
  });
});
