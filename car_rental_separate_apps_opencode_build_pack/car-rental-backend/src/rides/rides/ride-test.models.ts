/**
 * In-memory model harness for Local Rides Phase 2.3 unit specs.
 * Mirrors the small subset of Mongoose Model operations used by the services
 * (filters, lean, conditional findOneAndUpdate/updateOne/updateMany/deleteOne,
 * unique index duplicate-key simulation).
 */

export function cloneValue<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map((entry) => cloneValue(entry)) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, val] of Object.entries(value as any)) out[key] = cloneValue(val);
    return out as T;
  }
  return value;
}

function getPath(doc: any, path: string): any {
  return path.split('.').reduce((acc, key) => (acc == null ? undefined : acc[key]), doc);
}

function setPath(doc: any, path: string, value: any): void {
  const parts = path.split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
    target = target[parts[i]];
  }
  target[parts[parts.length - 1]] = value;
}

function deletePath(doc: any, path: string): void {
  const parts = path.split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target || typeof target !== 'object') return;
    target = target[parts[i]];
  }
  if (target && typeof target === 'object') delete target[parts[parts.length - 1]];
}

function toComparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const timestamp = new Date(value).getTime();
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return value;
}

function matchCondition(value: any, condition: any): boolean {
  if (condition && typeof condition === 'object' && !(condition instanceof Date) && !Array.isArray(condition)) {
    if (Array.isArray(condition.$in)) {
      if (!condition.$in.some((candidate: any) => toComparable(candidate) === toComparable(value))) return false;
    }
    if (Array.isArray(condition.$nin)) {
      if (condition.$nin.some((candidate: any) => toComparable(candidate) === toComparable(value))) return false;
    }
    if ('$ne' in condition) {
      if (toComparable(value) === toComparable(condition.$ne)) return false;
    }
    if ('$exists' in condition) {
      const exists = value !== undefined;
      if (condition.$exists === true && !exists) return false;
      if (condition.$exists === false && exists) return false;
    }
    if ('$gt' in condition) {
      if (value === undefined || value === null || toComparable(value) <= toComparable(condition.$gt)) return false;
    }
    if ('$gte' in condition) {
      if (value === undefined || value === null || toComparable(value) < toComparable(condition.$gte)) return false;
    }
    if ('$lt' in condition) {
      if (value === undefined || value === null || toComparable(value) >= toComparable(condition.$lt)) return false;
    }
    if ('$lte' in condition) {
      if (value === undefined || value === null || toComparable(value) > toComparable(condition.$lte)) return false;
    }
    return true;
  }
  if (condition === null) return value === null || value === undefined;
  return toComparable(value) === toComparable(condition);
}

export function matchesFilter(doc: any, filter: Record<string, any> | undefined): boolean {
  if (!filter) return true;
  for (const [key, condition] of Object.entries(filter)) {
    if (key === '$or') {
      if (!Array.isArray(condition) || !condition.some((entry) => matchesFilter(doc, entry))) return false;
      continue;
    }
    if (key === '$and') {
      if (!Array.isArray(condition) || !condition.every((entry) => matchesFilter(doc, entry))) return false;
      continue;
    }
    if (!matchCondition(getPath(doc, key), condition)) return false;
  }
  return true;
}

export function applyUpdate(doc: any, update: Record<string, any>, options: { forInsert?: boolean } = {}): void {
  if (!update || typeof update !== 'object') return;
  for (const [op, payload] of Object.entries(update)) {
    if (op === '$setOnInsert') {
      if (!options.forInsert || !payload || typeof payload !== 'object') continue;
      for (const [path, value] of Object.entries(payload as Record<string, any>)) {
        setPath(doc, path, cloneValue(value));
      }
    } else if (op === '$set' && payload && typeof payload === 'object') {
      for (const [path, value] of Object.entries(payload as Record<string, any>)) {
        setPath(doc, path, cloneValue(value));
      }
    } else if (op === '$unset' && payload && typeof payload === 'object') {
      for (const path of Object.keys(payload as Record<string, any>)) deletePath(doc, path);
    } else if (op === '$inc' && payload && typeof payload === 'object') {
      for (const [path, delta] of Object.entries(payload as Record<string, any>)) {
        const current = Number(getPath(doc, path) ?? 0);
        setPath(doc, path, current + Number(delta));
      }
    } else if (op === '$push' && payload && typeof payload === 'object') {
      for (const [path, rawPush] of Object.entries(payload as Record<string, any>)) {
        const existing = getPath(doc, path);
        let list: any[] = Array.isArray(existing) ? [...existing] : [];
        if (rawPush && typeof rawPush === 'object' && Array.isArray((rawPush as any).$each)) {
          list.push(...cloneValue((rawPush as any).$each));
          const slice = (rawPush as any).$slice;
          if (Number.isInteger(slice)) {
            list = slice < 0 ? list.slice(slice) : list.slice(0, slice);
          }
        } else {
          list.push(cloneValue(rawPush));
        }
        setPath(doc, path, list);
      }
    }
  }
}

export interface UniqueConstraint {
  name?: string;
  fields: string[];
  partialFilterExpression?: Record<string, any>;
}

export interface InMemoryModelOptions {
  name?: string;
  unique?: UniqueConstraint[];
  beforeCreate?: (doc: any) => void;
}

export interface InMemoryModel {
  rows: any[];
  model: any;
}

export function createInMemoryModel(options: InMemoryModelOptions = {}): InMemoryModel {
  const rows: any[] = [];
  let idSeq = 0;
  const unique = options.unique ?? [];

  function assertUnique(doc: any, ignoreRow?: any): void {
    for (const constraint of unique) {
      if (constraint.partialFilterExpression) {
        if (!matchesFilter(doc, constraint.partialFilterExpression)) continue;
      }
      const duplicate = rows.find((row) => {
        if (row === ignoreRow) return false;
        if (constraint.partialFilterExpression && !matchesFilter(row, constraint.partialFilterExpression)) return false;
        return constraint.fields.every(
          (field) => toComparable(getPath(row, field)) === toComparable(getPath(doc, field)),
        );
      });
      if (duplicate) {
        const error: any = new Error(
          `E11000 duplicate key error collection: ${options.name ?? 'test'} index: ${constraint.name ?? constraint.fields.join('_')}`,
        );
        error.code = 11000;
        error.keyPattern = Object.fromEntries(constraint.fields.map((field) => [field, 1]));
        error.keyValue = Object.fromEntries(constraint.fields.map((field) => [field, getPath(doc, field)]));
        throw error;
      }
    }
  }

  const model: any = {
    async create(payload: any): Promise<any> {
      const doc = cloneValue(payload);
      if (options.beforeCreate) options.beforeCreate(doc);
      if (doc._id === undefined) doc._id = `${options.name ?? 'doc'}_${++idSeq}`;
      if (doc.createdAt === undefined) doc.createdAt = new Date();
      doc.updatedAt = new Date();
      assertUnique(doc);
      rows.push(doc);
      return cloneValue(doc);
    },
    find(filter?: Record<string, any>) {
      let sortSpec: Record<string, any> | null = null;
      let skipCount = 0;
      let limitCount: number | null = null;
      const run = () => {
        let result = rows.filter((row) => matchesFilter(row, filter));
        if (sortSpec) {
          const [field, dir] = Object.entries(sortSpec)[0] ?? [];
          if (field) {
            result = [...result].sort((a, b) => {
              const av = toComparable(getPath(a, field));
              const bv = toComparable(getPath(b, field));
              if (av === bv) return 0;
              return (av > bv ? 1 : -1) * (Number(dir) < 0 ? -1 : 1);
            });
          }
        }
        if (skipCount > 0) result = result.slice(skipCount);
        if (limitCount !== null) result = result.slice(0, limitCount);
        return result.map((row) => cloneValue(row));
      };
      const query: any = {
        sort(spec: Record<string, any>) {
          sortSpec = spec;
          return query;
        },
        skip(count: number) {
          skipCount = count;
          return query;
        },
        limit(count: number) {
          limitCount = count;
          return query;
        },
        lean: async () => run(),
        then(resolve: any, reject: any) {
          return Promise.resolve(run()).then(resolve, reject);
        },
      };
      return query;
    },
    findOne(filter?: Record<string, any>) {
      const run = () => {
        const found = rows.find((row) => matchesFilter(row, filter));
        return found ? cloneValue(found) : null;
      };
      const query: any = {
        sort() {
          return query;
        },
        lean: async () => run(),
        then(resolve: any, reject: any) {
          return Promise.resolve(run()).then(resolve, reject);
        },
      };
      return query;
    },
    async updateOne(filter: Record<string, any>, update: Record<string, any>): Promise<any> {
      const row = rows.find((entry) => matchesFilter(entry, filter));
      if (!row) return { matchedCount: 0, modifiedCount: 0 };
      applyUpdate(row, update);
      row.updatedAt = new Date();
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async updateMany(filter: Record<string, any>, update: Record<string, any>): Promise<any> {
      let modifiedCount = 0;
      for (const row of rows) {
        if (!matchesFilter(row, filter)) continue;
        applyUpdate(row, update);
        row.updatedAt = new Date();
        modifiedCount += 1;
      }
      return { matchedCount: modifiedCount, modifiedCount };
    },
    async findOneAndUpdate(
      filter: Record<string, any>,
      update: Record<string, any>,
      opts?: { new?: boolean; upsert?: boolean },
    ): Promise<any> {
      const row = rows.find((entry) => matchesFilter(entry, filter));
      if (!row) {
        if (opts?.upsert !== true) return null;
        const doc: Record<string, any> = {};
        for (const [key, value] of Object.entries(filter ?? {})) {
          if (key.startsWith('$')) continue;
          if (value && typeof value === 'object' && !(value instanceof Date)) continue;
          setPath(doc, key, cloneValue(value));
        }
        applyUpdate(doc, update, { forInsert: true });
        if (doc._id === undefined) doc._id = `${options.name ?? 'doc'}_${++idSeq}`;
        doc.createdAt = doc.createdAt ?? new Date();
        doc.updatedAt = new Date();
        assertUnique(doc);
        rows.push(doc);
        return cloneValue(opts?.new === false ? {} : doc);
      }
      const before = cloneValue(row);
      applyUpdate(row, update);
      row.updatedAt = new Date();
      return cloneValue(opts?.new === false ? before : row);
    },
    async deleteOne(filter: Record<string, any>): Promise<any> {
      const index = rows.findIndex((entry) => matchesFilter(entry, filter));
      if (index < 0) return { deletedCount: 0 };
      rows.splice(index, 1);
      return { deletedCount: 1 };
    },
    async deleteMany(filter: Record<string, any>): Promise<any> {
      let deletedCount = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (matchesFilter(rows[i], filter)) {
          rows.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount };
    },
  };
  return { rows, model };
}
