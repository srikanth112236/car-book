import { ConflictException } from '@nestjs/common';
import { DEFAULT_IN_APP_PROMO_TEMPLATES } from './in-app-promos.seed-data';
import { InAppPromosService } from './in-app-promos.service';

describe('in-app-promos (Phase 1)', () => {
  it('defines 10 unique mobile-only draft starter templates', () => {
    expect(DEFAULT_IN_APP_PROMO_TEMPLATES).toHaveLength(10);
    const keys = new Set(DEFAULT_IN_APP_PROMO_TEMPLATES.map((t) => t.key));
    expect(keys.size).toBe(10);
    for (const tpl of DEFAULT_IN_APP_PROMO_TEMPLATES) {
      expect(tpl.audience).toBe('customer');
      expect(tpl.active).toBe(false);
      expect(tpl.isSystemSeed).toBe(true);
    }
  });

  it('seeds missing templates idempotently', async () => {
    const created: string[] = [];
    const templateModel: any = {
      exists: jest.fn(async ({ key }: any) => created.includes(key)),
      create: jest.fn(async (doc: any) => created.push(doc.key)),
      countDocuments: jest.fn(async () => created.length),
    };
    const svc = new InAppPromosService(
      templateModel,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { emitToAllTenants: jest.fn(), emitToCompany: jest.fn(), emitToCustomers: jest.fn() } as any,
    );

    const first = await svc.seedDefaults();
    expect(first.inserted).toBe(10);
    expect(first.skipped).toBe(0);

    const second = await svc.seedDefaults();
    expect(second.inserted).toBe(0);
    expect(second.skipped).toBe(10);
  });

  it('rejects duplicate reward claim by same user', async () => {
    const templateModel: any = {
      findById: jest.fn(() => ({
        lean: async () => ({
          _id: 'tpl_1',
          key: 'scratch_and_ride',
          active: true,
          format: 'scratch_card',
          totalClaimsLimit: 100,
          claimsCount: 1,
          couponCode: 'SCRATCH50',
          interactiveConfig: { minRewardRs: 20, maxRewardRs: 75 },
        }),
      })),
    };
    const claimModel: any = {
      findOne: jest.fn(() => ({ lean: async () => ({ _id: 'claim_existing' }) })),
    };
    const svc = new InAppPromosService(
      templateModel,
      {} as any,
      claimModel,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      svc.claimReward({ templateId: 'tpl_1', userId: 'u_1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
