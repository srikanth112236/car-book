import { BadRequestException } from '@nestjs/common';
import { RiderMilestonesService } from './rider-milestones.service';

describe('RiderMilestonesService (Phase 3)', () => {
  const NOW = new Date('2026-12-21T10:00:00.000Z');
  const actor = { companyId: 'comp_a', riderId: 'rider_1' };

  function makeService(overrides: { rider?: any; entries?: any[] } = {}) {
    const ledger: any = {
      requireRider: jest.fn(async () => overrides.rider ?? {
        riderId: 'rider_1',
        companyId: 'comp_a',
        completedJobs: 21,
        rating: 4.9,
        ratingCount: 12,
      }),
      getEntriesRaw: jest.fn(async () => overrides.entries ?? []),
      listIncentives: jest.fn(async () => [{ entryId: 'inc_1', type: 'incentive' }]),
    };
    return { service: new RiderMilestonesService(ledger), ledger };
  }

  it('computes milestones from rider counters plus only in-window job_earning ledger entries', async () => {
    const within = new Date(NOW.getTime() - 60_000);
    const outside = new Date(NOW.getTime() - 30 * 24 * 3600_000);
    const h = makeService({
      entries: [
        { type: 'job_earning', createdAt: within },
        { type: 'job_earning', createdAt: within },
        { type: 'job_earning', createdAt: outside },
        { type: 'incentive', createdAt: within },
        { type: 'penalty', createdAt: within },
      ],
    });
    const result = await h.service.getMilestones(actor as any, { now: NOW });
    expect(h.ledger.requireRider).toHaveBeenCalledWith('comp_a', 'rider_1');
    expect(h.ledger.getEntriesRaw).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      expect.objectContaining({ from: expect.any(Date), to: NOW }),
    );
    expect(result.summary).toMatchObject({
      completedJobs: 21,
      weeklyJobs: 2,
      achieved: 3,
      nextMilestoneId: 'lifetime_25',
    });
    expect(result.milestones.find((item) => item.id === 'weekly_5')).toMatchObject({
      current: 2,
      achieved: false,
    });
  });

  it('scopes incentive listing through the ledger service and rejects missing principal scope', async () => {
    const h = makeService();
    await expect(h.service.listIncentives(actor as any, { page: 2, limit: 10 })).resolves.toEqual([
      { entryId: 'inc_1', type: 'incentive' },
    ]);
    expect(h.ledger.listIncentives).toHaveBeenCalledWith(actor, { page: 2, limit: 10 });
    await expect(h.service.getMilestones({ companyId: '', riderId: 'rider_1' } as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(h.service.listIncentives({ companyId: 'comp_a', riderId: '' } as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
