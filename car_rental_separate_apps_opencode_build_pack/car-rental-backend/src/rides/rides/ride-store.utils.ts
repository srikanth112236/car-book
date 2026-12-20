import { withTransaction } from '../../common/utils/transaction.util';

/** Store helpers shared by Local Rides services (Phase 2.3; test-friendly). */

export function toPlain<T = any>(value: any): T | null {
  if (!value) return value as null;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

export function cleanId(value: unknown, label: string): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) throw new Error(`${label} is required`);
  return id;
}

export function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

export function normalizeNow(now: unknown): Date {
  if (now === undefined || now === null) return new Date();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error('now must be a valid Date');
  }
  return now;
}

function applyQueryOptions(query: any, session?: any, options?: { sort?: any; limit?: number }): any {
  if (!query || typeof query !== 'object') return query;
  if (session && typeof query.session === 'function') query = query.session(session);
  if (options?.sort && typeof query.sort === 'function') query = query.sort(options.sort);
  if (options?.limit && typeof query.limit === 'function') query = query.limit(options.limit);
  if (typeof query.lean === 'function') query = query.lean();
  return query;
}

export async function findOneLean(
  model: any,
  filter: Record<string, any>,
  session?: any,
  options?: { sort?: any },
): Promise<any | null> {
  if (!model || typeof model.findOne !== 'function') return null;
  const query = applyQueryOptions(model.findOne(filter), session, options);
  const row = await query;
  return toPlain(row);
}

export async function findManyLean(
  model: any,
  filter: Record<string, any>,
  session?: any,
  options?: { sort?: any; limit?: number; skip?: number },
): Promise<any[]> {
  if (!model || typeof model.find !== 'function') return [];
  let query = model.find(filter);
  if (options?.skip && query && typeof query.skip === 'function') query = query.skip(options.skip);
  const finalQuery = applyQueryOptions(query, session, options);
  const rows = await finalQuery;
  return (Array.isArray(rows) ? rows : rows ? [rows] : []).map((row: any) => toPlain(row));
}

export async function createDoc(model: any, doc: Record<string, any>, session?: any): Promise<any> {
  const created = session ? await model.create(doc, { session }) : await model.create(doc);
  return toPlain(created);
}

export async function updateOneModel(
  model: any,
  filter: Record<string, any>,
  update: Record<string, any>,
  session?: any,
): Promise<number> {
  if (!model || typeof model.updateOne !== 'function') return 0;
  const result = session
    ? await model.updateOne(filter, update, { session })
    : await model.updateOne(filter, update);
  return Number(result?.modifiedCount ?? result?.nModified ?? 0);
}

export async function findOneAndUpdateLean(
  model: any,
  filter: Record<string, any>,
  update: Record<string, any>,
  options?: Record<string, any>,
  session?: any,
): Promise<any | null> {
  if (!model || typeof model.findOneAndUpdate !== 'function') return null;
  const opts = { new: true, ...(options ?? {}), ...(session ? { session } : {}) };
  const row = await model.findOneAndUpdate(filter, update, opts);
  return toPlain(row);
}

export async function deleteOneModel(
  model: any,
  filter: Record<string, any>,
  session?: any,
): Promise<number> {
  if (!model || typeof model.deleteOne !== 'function') return 0;
  const result = session
    ? await model.deleteOne(filter, { session })
    : await model.deleteOne(filter);
  return Number(result?.deletedCount ?? 0);
}

export async function updateManyModel(
  model: any,
  filter: Record<string, any>,
  update: Record<string, any>,
  session?: any,
): Promise<number> {
  if (!model) return 0;
  try {
    if (typeof model.updateMany === 'function') {
      const result = session
        ? await model.updateMany(filter, update, { session })
        : await model.updateMany(filter, update);
      return Number(result?.modifiedCount ?? result?.nModified ?? 0);
    }
    if (typeof model.updateOne === 'function') {
      const result = session
        ? await model.updateOne(filter, update, { session })
        : await model.updateOne(filter, update);
      return Number(result?.modifiedCount ?? result?.nModified ?? 0);
    }
  } catch {
    return 0;
  }
  return 0;
}

export async function runRideTransaction<T>(
  model: any,
  fn: (session?: any) => Promise<T>,
): Promise<T> {
  const db = model?.db;
  if (!db) return fn(undefined);
  return withTransaction(db, fn);
}
