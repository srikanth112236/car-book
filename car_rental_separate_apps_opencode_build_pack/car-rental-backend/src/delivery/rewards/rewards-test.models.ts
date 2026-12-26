/**
 * Lightweight in-memory Mongoose-like model harness for rewards Phase 2 specs.
 * Supports the subset of operations used by CommissionSlabService and
 * FreeDayCreditService (equality + $gte/$lt/$lte/$gt/$in/$ne/$exists/$or).
 */

type Row = Record<string, any>;

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map((item) => clone(item)) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, val] of Object.entries(value as Record<string, any>)) out[key] = clone(val);
    return out as T;
  }
  return value;
}

function getPath(doc: any, path: string): any {
  return String(path)
    .split('.')
    .reduce((acc, key) => (acc == null ? undefined : acc[key]), doc);
}

function setPath(doc: any, path: string, value: any): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
    target = target[parts[i]];
  }
  target[parts[parts.length - 1]] = value;
}

function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return value;
}

function matchCondition(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    if (Array.isArray(expected.$in)) {
      if (!expected.$in.some((entry: any) => comparable(entry) === comparable(actual))) return false;
    }
    if (Array.isArray(expected.$nin)) {
      if (expected.$nin.some((entry: any) => comparable(entry) === comparable(actual))) return false;
    }
    if ('$ne' in expected && comparable(actual) === comparable(expected.$ne)) return false;
    if ('$exists' in expected) {
      const exists = actual !== undefined;
      if (Boolean(expected.$exists) !== exists) return false;
    }
    if ('$gte' in expected) {
      if (actual === undefined || actual === null || comparable(actual) < comparable(expected.$gte)) return false;
    }
    if ('$gt' in expected) {
      if (actual === undefined || actual === null || comparable(actual) <= comparable(expected.$gt)) return false;
    }
    if ('$lte' in expected) {
      if (actual === undefined || actual === null || comparable(actual) > comparable(expected.$lte)) return false;
    }
    if ('$lt' in expected) {
      if (actual === undefined || actual === null || comparable(actual) >= comparable(expected.$lt)) return false;
    }
    return true;
  }
  if (expected === null) return actual === null || actual === undefined;
  return comparable(actual) === comparable(expected);
}

export function matchesRewardFilter(doc: Row, filter: Record<string, any> = {}): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or' && Array.isArray(expected)) {
      if (!expected.some((entry) => matchesRewardFilter(doc, entry))) return false;
      continue;
    }
    if (key === '$and' && Array.isArray(expected)) {
      if (!expected.every((entry) => matchesRewardFilter(doc, entry))) return false;
      continue;
    }
    if (!matchCondition(getPath(doc, key), expected)) return false;
  }
  return true;
}

function applyUpdate(doc: Row, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update?.$set ?? {})) setPath(doc, key, clone(value));
  for (const [key, delta] of Object.entries(update?.$inc ?? {})) {
    setPath(doc, key, Number(getPath(doc, key) ?? 0) + Number(delta));
  }
  for (const [key, value] of Object.entries(update?.$addToSet ?? {})) {
    const current = getPath(doc, key);
    const list = Array.isArray(current) ? [...current] : [];
    const entry = value && typeof value === 'object' && '$each' in value ? value.$each : [value];
    for (const item of Array.isArray(entry) ? entry : [entry]) {
      if (!list.some((existing) => comparable(existing) === comparable(item))) list.push(clone(item));
    }
    setPath(doc, key, list);
  }
  for (const key of Object.keys(update?.$unset ?? {})) {
    const parts = key.split('.');
    const last = parts.pop()!;
    const parent = parts.reduce((acc: any, part) => (acc == null ? undefined : acc[part]), doc);
    if (parent && typeof parent === 'object') delete parent[last];
    else delete doc[key];
  }
}

export interface RewardFakeUniqueIndex {
  name: string;
  fields: string[];
}

export class RewardFakeModel {
  rows: Row[] = [];
  private seq = 0;
  private uniqueIndexes: RewardFakeUniqueIndex[] = [];

  constructor(seed: Row[] = [], options: { uniqueIndexes?: RewardFakeUniqueIndex[] } = {}) {
    this.rows = seed.map((row) => ({ _id: row._id ?? `id_${++this.seq}`, ...clone(row) }));
    this.uniqueIndexes = options.uniqueIndexes ?? [];
  }

  private query(items: Row[]) {
    let list = [...items];
    const q: any = {
      sort(spec?: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          list.sort((a, b) => {
            for (const [key, dir] of entries) {
              const av = getPath(a, key);
              const bv = getPath(b, key);
              if (av === bv) continue;
              const cmp = av > bv ? 1 : -1;
              return dir === 1 ? cmp : -cmp;
            }
            return 0;
          });
        }
        return q;
      },
      skip(n: number) {
        list = list.slice(n);
        return q;
      },
      limit(n: number) {
        list = list.slice(0, n);
        return q;
      },
      lean: async () => list.map(clone),
      then(resolve: any, reject: any) {
        return Promise.resolve(list.map(clone)).then(resolve, reject);
      },
    };
    return q;
  }

  find(filter: Record<string, any> = {}) {
    return this.query(this.rows.filter((row) => matchesRewardFilter(row, filter)));
  }

  findOne(filter: Record<string, any> = {}) {
    let sortSpec: Record<string, 1 | -1> | undefined;
    const pick = () => {
      const list = this.rows.filter((entry) => matchesRewardFilter(entry, filter));
      if (sortSpec) {
        const entries = Object.entries(sortSpec);
        list.sort((a, b) => {
          for (const [key, dir] of entries) {
            const av = getPath(a, key);
            const bv = getPath(b, key);
            if (av === bv) continue;
            const cmp = av > bv ? 1 : -1;
            return dir === 1 ? cmp : -cmp;
          }
          return 0;
        });
      }
      return list[0] ?? null;
    };
    const q: any = {
      sort(spec?: Record<string, 1 | -1>) {
        sortSpec = spec;
        return q;
      },
      lean: async () => {
        const row = pick();
        return row ? clone(row) : null;
      },
      then(resolve: any, reject: any) {
        const row = pick();
        return Promise.resolve(row ? clone(row) : null).then(resolve, reject);
      },
    };
    return q;
  }

  async countDocuments(filter: Record<string, any> = {}) {
    return this.rows.filter((row) => matchesRewardFilter(row, filter)).length;
  }

  private assertUnique(doc: Row): void {
    for (const index of this.uniqueIndexes) {
      const duplicate = this.rows.find((row) =>
        index.fields.every(
          (field) => comparable(getPath(row, field)) === comparable(getPath(doc, field)),
        ),
      );
      if (duplicate) {
        const error: any = new Error(`E11000 duplicate key error: ${index.name}`);
        error.code = 11000;
        error.keyPattern = Object.fromEntries(index.fields.map((field) => [field, 1]));
        throw error;
      }
    }
  }

  async create(input: Row | Row[]) {
    const make = (doc: Row) => {
      const stored = {
        _id: `id_${++this.seq}`,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...clone(doc),
      };
      this.assertUnique(stored);
      this.rows.push(stored);
      return clone(stored);
    };
    return Array.isArray(input) ? input.map(make) : make(input);
  }

  async findOneAndUpdate(
    filter: Record<string, any>,
    update: Record<string, any>,
    options: { upsert?: boolean; new?: boolean } = {},
  ) {
    let row = this.rows.find((entry) => matchesRewardFilter(entry, filter));
    if (!row) {
      if (!options?.upsert) return null;
      row = {
        _id: `id_${++this.seq}`,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      for (const [key, value] of Object.entries(filter ?? {})) {
        if (key.startsWith('$')) continue;
        if (value && typeof value === 'object' && !(value instanceof Date)) continue;
        setPath(row, key, clone(value));
      }
      for (const [key, value] of Object.entries(update?.$setOnInsert ?? {})) {
        setPath(row, key, clone(value));
      }
      applyUpdate(row, update);
      this.assertUnique(row);
      this.rows.push(row);
      return clone(row);
    }
    applyUpdate(row, update);
    row.updatedAt = new Date();
    return clone(row);
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>) {
    const row = this.rows.find((entry) => matchesRewardFilter(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(row, update);
    row.updatedAt = new Date();
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async updateMany(filter: Record<string, any>, update: Record<string, any>) {
    let count = 0;
    for (const row of this.rows) {
      if (!matchesRewardFilter(row, filter)) continue;
      applyUpdate(row, update);
      count += 1;
    }
    return { matchedCount: count, modifiedCount: count };
  }
}
