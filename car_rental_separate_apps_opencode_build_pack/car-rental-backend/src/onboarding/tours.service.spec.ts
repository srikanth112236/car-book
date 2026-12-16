import { BadRequestException } from '@nestjs/common';
import { ToursService } from './tours.service';

function build() {
  const rows: any[] = [];
  const progressModel: any = {
    find: jest.fn(() => ({ lean: async () => rows })),
    findOneAndUpdate: jest.fn(async (filter: any, update: any) => {
      const existing = rows.find((row) => row.tourId === filter.tourId && row.userId === filter.userId);
      const next: any = { ...(existing || filter), ...(update.$set || {}) };
      if (update.$unset) {
        for (const key of Object.keys(update.$unset)) delete next[key];
      }
      if (existing) Object.assign(existing, next);
      else rows.push(next);
      return next;
    }),
    deleteOne: jest.fn(async (filter: any) => {
      const idx = rows.findIndex((row) => row.tourId === filter.tourId && row.userId === filter.userId);
      if (idx >= 0) rows.splice(idx, 1);
      return { deletedCount: idx >= 0 ? 1 : 0 };
    }),
    deleteMany: jest.fn(async (filter: any) => {
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].userId === filter.userId && rows[i].companyId === filter.companyId) rows.splice(i, 1);
      }
      return { deletedCount: 1 };
    }),
  };
  const user: any = { tourAutoDisabled: false };
  const userModel: any = {
    findById: jest.fn(() => ({
      select: () => ({ lean: async () => user }),
    })),
    updateOne: jest.fn(async (_filter: any, update: any) => {
      user.tourAutoDisabled = Boolean(update.$set.tourAutoDisabled);
      return { modifiedCount: 1 };
    }),
  };
  const svc = new ToursService(progressModel, userModel);
  return { svc, rows, progressModel, userModel, user };
}

const actor: any = { sub: 'u1', companyId: 'c1', email: 'owner@example.com', permissions: ['*'] };

describe('ToursService', () => {
  it('returns progress and auto-disabled preference', async () => {
    const { svc, rows } = build();
    rows.push({ companyId: 'c1', userId: 'u1', tourId: 'dashboard', status: 'completed', completedAt: new Date() });
    const result = await svc.getProgress(actor);
    expect(result.autoDisabled).toBe(false);
    expect(result.progress).toHaveLength(1);
    expect(result.progress[0]).toEqual(expect.objectContaining({ tourId: 'dashboard', status: 'completed' }));
  });

  it('completes, dismisses, resets and resets all for the acting user', async () => {
    const { svc, rows } = build();
    await svc.complete(actor, 'dashboard');
    expect(rows[0]).toEqual(expect.objectContaining({ tourId: 'dashboard', status: 'completed' }));
    await svc.dismiss(actor, 'bookings');
    expect(rows.find((row) => row.tourId === 'bookings').status).toBe('dismissed');
    await svc.reset(actor, 'dashboard');
    expect(rows.find((row) => row.tourId === 'dashboard')).toBeUndefined();
    await svc.resetAll(actor);
    expect(rows).toHaveLength(0);
  });

  it('persists auto-start preference on the user document', async () => {
    const { svc, userModel, user } = build();
    const result = await svc.setPreferences(actor, { autoDisabled: true });
    expect(result.autoDisabled).toBe(true);
    expect(user.tourAutoDisabled).toBe(true);
    expect(userModel.updateOne).toHaveBeenCalledWith(
      { _id: 'u1', companyId: 'c1' },
      { $set: { tourAutoDisabled: true } },
    );
  });

  it('rejects malformed tour ids and missing identity', async () => {
    const { svc } = build();
    await expect(svc.complete(actor, '../bad id')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.getProgress({} as any)).rejects.toThrow(/Authentication required/i);
  });
});
