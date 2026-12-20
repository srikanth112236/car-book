import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { RideCustomerBearerGuard } from './ride-customer-auth';

function context(token?: string) {
  const req: any = { headers: token ? { authorization: `Bearer ${token}` } : {} };
  return {
    req,
    ctx: {
      switchToHttp: () => ({ getRequest: () => req }),
    } as any,
  };
}

describe('RideCustomerBearerGuard (Phase 2.3)', () => {
  const guardWith = (payload: any) => {
    const jwt: any = {
      verifyAsync: jest.fn(async (token: string) => {
        if (token === 'bad') throw new Error('invalid');
        return payload;
      }),
    };
    return new RideCustomerBearerGuard(jwt, undefined);
  };

  it('accepts a customer JWT and attaches the principal', async () => {
    const { req, ctx } = context('good');
    const guard = guardWith({ kind: 'customer', customerId: 'cust_1', companyId: 'comp_a', sub: 'u1', phone: '9876543210' });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.rideCustomer).toEqual({
      customerId: 'cust_1',
      companyId: 'comp_a',
      userId: 'u1',
      phone: '9876543210',
    });
  });

  it('rejects missing/invalid tokens, rider tokens and staff tokens', async () => {
    await expect(guardWith({}).canActivate(context().ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(guardWith({}).canActivate(context('bad').ctx)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      guardWith({ kind: 'rider', riderId: 'rider_1', companyId: 'comp_a' }).canActivate(context('good').ctx),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guardWith({ role: 'admin', companyId: 'comp_a', sub: 'u1' }).canActivate(context('good').ctx),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guardWith({ kind: 'customer', companyId: 'comp_a' }).canActivate(context('good').ctx),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guardWith({ customerId: 'cust_1', companyId: '' }).canActivate(context('good').ctx),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
