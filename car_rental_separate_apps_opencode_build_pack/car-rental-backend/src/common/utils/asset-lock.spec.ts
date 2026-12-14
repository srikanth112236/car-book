import { ConflictException } from '@nestjs/common';
import { withAssetLock } from './asset-lock.util';

function fakeConnection(acquire: boolean) {
  const state: { released: boolean; acquiredToken?: string } = { released: false };
  const col = {
    findOneAndUpdate: async (_filter: any, update: any) => {
      if (!acquire) return null;
      state.acquiredToken = update.$set.token;
      return update.$set;
    },
    updateOne: async () => {
      state.released = true;
      return { modifiedCount: 1 };
    },
  };
  return { conn: { collection: () => col } as any, state };
}

describe('withAssetLock', () => {
  it('runs the callback and releases the lease', async () => {
    const { conn, state } = fakeConnection(true);
    const result = await withAssetLock(conn, 'c1', 'v1', async () => 42);
    expect(result).toBe(42);
    expect(state.acquiredToken).toBeTruthy();
    expect(state.released).toBe(true);
  });

  it('releases the lease when the callback throws', async () => {
    const { conn, state } = fakeConnection(true);
    await expect(
      withAssetLock(conn, 'c1', 'v1', async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(state.released).toBe(true);
  });

  it('fails with a conflict when the asset stays locked', async () => {
    const { conn } = fakeConnection(false);
    await expect(
      withAssetLock(conn, 'c1', 'v1', async () => 1, { waitMs: 60 }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
