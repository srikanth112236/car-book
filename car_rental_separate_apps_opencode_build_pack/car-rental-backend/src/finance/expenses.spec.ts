import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ExpensesService } from './expenses.service';
import { AuthUser } from '../common/decorators/current-user.decorator';

function user(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    sub: 'user_1',
    email: 'user@example.com',
    companyId: 'comp_test',
    branchIds: ['branch_1'],
    allBranches: true,
    roleIds: [],
    permissions: ['payments.manage'],
    ...overrides,
  };
}

function serviceWithSettings(approvals: Record<string, any> = {}) {
  const expenses: any = {
    db: {
      collection: () => ({
        findOne: async () => ({ companyId: 'comp_test', approvals }),
      }),
    },
  };
  return new ExpensesService(expenses, {} as any, {} as any, { write: jest.fn() } as any);
}

describe('Expense approval policy', () => {
  it('blocks a staff member from deciding their own expense', async () => {
    const service = serviceWithSettings();
    await expect(
      (service as any).assertCanDecide(user(), { createdBy: 'user_1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('requires a reason when an owner approves their own expense', async () => {
    const service = serviceWithSettings();
    await expect(
      (service as any).assertCanDecide(user({ isTenantAdmin: true }), { createdBy: 'user_1' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows an owner override with a written reason', async () => {
    const service = serviceWithSettings();
    await expect(
      (service as any).assertCanDecide(user({ isTenantAdmin: true }), { createdBy: 'user_1' }, 'Owner reviewed it'),
    ).resolves.toBeUndefined();
  });

  it('honours a never-self-approve policy', async () => {
    const service = serviceWithSettings({ selfApproval: 'never' });
    await expect(
      (service as any).assertCanDecide(user({ isTenantAdmin: true }), { createdBy: 'user_1' }, 'Owner reviewed it'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows a different approver with payments.manage', async () => {
    const service = serviceWithSettings();
    await expect(
      (service as any).assertCanDecide(user(), { createdBy: 'someone_else' }),
    ).resolves.toBeUndefined();
  });

  it('blocks a user without payments.manage', async () => {
    const service = serviceWithSettings();
    await expect(
      (service as any).assertCanDecide(user({ permissions: [] }), { createdBy: 'someone_else' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
