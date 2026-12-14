import { AuthService } from './auth.service';

function service(handlers: Record<string, any>) {
  const svc: any = Object.create(AuthService.prototype);
  svc.users = {
    updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    db: {
      collection: jest.fn((name: string) => handlers[name] ?? {
        findOne: jest.fn().mockResolvedValue(null),
        updateOne: jest.fn(),
      }),
    },
  };
  return svc;
}

describe('AuthService principal links', () => {
  it('links a legacy driver login by email and persists both sides', async () => {
    const drivers = {
      findOne: jest.fn().mockResolvedValue({ _id: 'drv1' }),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const svc = service({ drivers });
    const user: any = {
      _id: 'u1',
      companyId: 'comp1',
      role: 'DRIVER',
      email: 'Driver@Example.com',
      phone: '9999999999',
    };
    await svc.resolvePrincipalLinks(user);
    expect(user.driverId).toBe('drv1');
    expect(drivers.updateOne).toHaveBeenCalledWith(
      { _id: 'drv1' },
      { $set: { userId: 'u1' } },
    );
    expect(svc.users.updateOne).toHaveBeenCalledWith(
      { _id: 'u1' },
      { $set: { driverId: 'drv1' } },
    );
  });

  it('links a customer by explicit userId first', async () => {
    const customers = {
      findOne: jest.fn().mockResolvedValue({ _id: 'cust1' }),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const svc = service({ customers });
    const user: any = { _id: 'u2', companyId: 'comp1', role: 'CUSTOMER', email: 'c@x.com' };
    await svc.resolvePrincipalLinks(user);
    expect(user.customerId).toBe('cust1');
    expect(customers.findOne).toHaveBeenCalledWith(
      { companyId: 'comp1', userId: 'u2' },
      { projection: { _id: 1 } },
    );
    expect(svc.users.updateOne).toHaveBeenCalledWith(
      { _id: 'u2' },
      { $set: { customerId: 'cust1' } },
    );
  });

  it('leaves staff accounts untouched', async () => {
    const svc = service({});
    const user: any = { _id: 'u3', companyId: 'comp1', role: 'STAFF' };
    await svc.resolvePrincipalLinks(user);
    expect(user.driverId).toBeUndefined();
    expect(user.customerId).toBeUndefined();
    expect(svc.users.db.collection).not.toHaveBeenCalled();
  });
});
