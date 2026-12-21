export interface FakeStreamEntry {
  id: string;
  fields: string[];
}

interface FakePendingEntry {
  consumer: string;
  idleMs: number;
  deliveries: number;
}

interface FakeGroup {
  lastId: string;
  pending: Map<string, FakePendingEntry>;
}

/**
 * Small in-memory Redis fake for Phase 8.2 backbone tests: strings with NX/EX,
 * sets, sorted sets and Streams with consumer groups. No external Redis needed.
 */
export class FakeBackboneRedis {
  strings = new Map<string, string>();
  ttls = new Map<string, number>();
  sets = new Map<string, Set<string>>();
  zsets = new Map<string, Map<string, number>>();
  streams = new Map<string, FakeStreamEntry[]>();
  groups = new Map<string, Map<string, FakeGroup>>();
  fail = false;
  private seq = 0;

  private guard(name: string): void {
    if (this.fail) throw new Error(`redis ${name} unavailable`);
  }

  private nextId(): string {
    this.seq += 1;
    return `${Date.now()}-${String(this.seq).padStart(6, '0')}`;
  }

  async get(key: string): Promise<string | null> {
    this.guard('get');
    return this.strings.get(key) ?? null;
  }

  async set(key: string, value: string, ...args: any[]): Promise<'OK' | null> {
    this.guard('set');
    let nx = false;
    let ttl: number | undefined;
    for (let i = 0; i < args.length; i += 1) {
      const token = String(args[i]).toUpperCase();
      if (token === 'NX') nx = true;
      else if (token === 'EX') {
        ttl = Number(args[i + 1]);
        i += 1;
      }
    }
    if (nx && this.strings.has(key)) return null;
    this.strings.set(key, String(value));
    if (ttl !== undefined) this.ttls.set(key, ttl);
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    this.guard('del');
    let count = 0;
    for (const key of keys) {
      if (
        this.strings.delete(key) ||
        this.sets.delete(key) ||
        this.zsets.delete(key) ||
        this.streams.delete(key)
      ) {
        count += 1;
      }
      this.ttls.delete(key);
    }
    return count;
  }

  async expire(key: string, ttl: number): Promise<number> {
    this.guard('expire');
    this.ttls.set(key, ttl);
    return 1;
  }

  async sadd(key: string, ...members: string[]): Promise<number> {
    this.guard('sadd');
    const set = this.sets.get(key) ?? new Set<string>();
    let added = 0;
    for (const member of members) {
      if (!set.has(String(member))) {
        set.add(String(member));
        added += 1;
      }
    }
    this.sets.set(key, set);
    return added;
  }

  async srem(key: string, ...members: string[]): Promise<number> {
    this.guard('srem');
    const set = this.sets.get(key);
    if (!set) return 0;
    let removed = 0;
    for (const member of members) {
      if (set.delete(String(member))) removed += 1;
    }
    return removed;
  }

  async smembers(key: string): Promise<string[]> {
    this.guard('smembers');
    return [...(this.sets.get(key) ?? new Set<string>())];
  }

  async zadd(key: string, score: number, member: string): Promise<number> {
    this.guard('zadd');
    const map = this.zsets.get(key) ?? new Map<string, number>();
    const exists = map.has(String(member));
    map.set(String(member), Number(score));
    this.zsets.set(key, map);
    return exists ? 0 : 1;
  }

  async zrem(key: string, ...members: string[]): Promise<number> {
    this.guard('zrem');
    const map = this.zsets.get(key);
    if (!map) return 0;
    let removed = 0;
    for (const member of members) {
      if (map.delete(String(member))) removed += 1;
    }
    return removed;
  }

  async zcard(key: string): Promise<number> {
    this.guard('zcard');
    return this.zsets.get(key)?.size ?? 0;
  }

  async zrangebyscore(
    key: string,
    min: string | number,
    max: string | number,
    ...args: any[]
  ): Promise<string[]> {
    this.guard('zrangebyscore');
    const map = this.zsets.get(key);
    if (!map) return [];
    const minNum = String(min) === '-inf' ? -Infinity : Number(min);
    const maxNum = String(max) === '+inf' ? Infinity : Number(max);
    let entries = [...map.entries()]
      .filter(([, score]) => score >= minNum && score <= maxNum)
      .sort((a, b) => (a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] - b[1]));
    const limitIndex = args.findIndex((entry) => String(entry).toUpperCase() === 'LIMIT');
    if (limitIndex >= 0) {
      const offset = Math.max(0, Number(args[limitIndex + 1]) || 0);
      const count = Math.max(0, Number(args[limitIndex + 2]) || 0);
      entries = entries.slice(offset, offset + count);
    }
    return entries.map(([member]) => member);
  }

  async xadd(key: string, ...args: any[]): Promise<string> {
    this.guard('xadd');
    let maxLen: number | null = null;
    for (let i = 0; i < args.length; i += 1) {
      if (String(args[i]).toUpperCase() === 'MAXLEN') {
        let j = i + 1;
        if (String(args[j]) === '~' || String(args[j]) === '=') j += 1;
        maxLen = Number(args[j]);
        break;
      }
    }
    const star = args.findIndex((entry) => String(entry) === '*');
    const id = star >= 0 ? this.nextId() : String(args[0]);
    const fields = args.slice(star >= 0 ? star + 1 : 1).map((entry) => String(entry));
    const list = this.streams.get(key) ?? [];
    list.push({ id, fields });
    if (maxLen !== null && maxLen > 0 && list.length > maxLen) {
      list.splice(0, list.length - maxLen);
    }
    this.streams.set(key, list);
    return id;
  }

  async xlen(key: string): Promise<number> {
    this.guard('xlen');
    return this.streams.get(key)?.length ?? 0;
  }

  async xrange(key: string, _min: string, _max: string, ...args: any[]): Promise<any[]> {
    this.guard('xrange');
    let count = Infinity;
    const countIdx = args.findIndex((entry) => String(entry).toUpperCase() === 'COUNT');
    if (countIdx >= 0) count = Number(args[countIdx + 1]);
    const entries = (this.streams.get(key) ?? []).slice(0, count);
    return entries.map((entry) => [entry.id, [...entry.fields]]);
  }

  async xdel(key: string, ...ids: string[]): Promise<number> {
    this.guard('xdel');
    const list = this.streams.get(key);
    if (!list) return 0;
    const wanted = new Set(ids.map(String));
    const before = list.length;
    this.streams.set(
      key,
      list.filter((entry) => !wanted.has(entry.id)),
    );
    return before - (this.streams.get(key)?.length ?? 0);
  }

  async xgroup(
    command: string,
    key: string,
    group: string,
    startId = '0',
    ...rest: any[]
  ): Promise<'OK'> {
    this.guard('xgroup');
    if (String(command).toUpperCase() !== 'CREATE') return 'OK';
    if (rest.some((entry) => String(entry).toUpperCase() === 'MKSTREAM')) {
      if (!this.streams.has(key)) this.streams.set(key, []);
    }
    const groups = this.groups.get(key) ?? new Map<string, FakeGroup>();
    if (groups.has(group)) throw new Error('BUSYGROUP Consumer Group name already exists');
    groups.set(group, {
      lastId: String(startId) === '$' ? this.lastStreamId(key) : String(startId || '0-0'),
      pending: new Map(),
    });
    this.groups.set(key, groups);
    return 'OK';
  }

  private lastStreamId(key: string): string {
    const list = this.streams.get(key) ?? [];
    return list.length ? list[list.length - 1].id : '0-0';
  }

  async xreadgroup(...args: any[]): Promise<any[] | null> {
    this.guard('xreadgroup');
    const streamsIdx = args.findIndex((entry) => String(entry).toUpperCase() === 'STREAMS');
    if (streamsIdx < 0) return null;
    const group = String(args[1]);
    const consumer = String(args[2]);
    let count = Infinity;
    const countIdx = args.findIndex((entry) => String(entry).toUpperCase() === 'COUNT');
    if (countIdx >= 0) count = Number(args[countIdx + 1]);
    const key = String(args[streamsIdx + 1]);
    const groups = this.groups.get(key);
    const state = groups?.get(group);
    if (!state) return null;
    const entries = (this.streams.get(key) ?? []).filter((entry) => entry.id > state.lastId);
    const batch = entries.slice(0, count);
    if (batch.length === 0) return null;
    for (const entry of batch) {
      state.lastId = entry.id;
      state.pending.set(entry.id, { consumer, idleMs: 0, deliveries: 1 });
    }
    return [[key, batch.map((entry) => [entry.id, [...entry.fields]])]];
  }

  async xack(key: string, group: string, ...ids: string[]): Promise<number> {
    this.guard('xack');
    const state = this.groups.get(key)?.get(group);
    if (!state) return 0;
    let acked = 0;
    for (const id of ids) {
      if (state.pending.delete(String(id))) acked += 1;
    }
    return acked;
  }

  async xpending(
    key: string,
    group: string,
    _idleMode: string,
    minIdleMs: number,
    _start: string,
    _end: string,
    count: number,
  ): Promise<any[]> {
    this.guard('xpending');
    const state = this.groups.get(key)?.get(group);
    if (!state) return [];
    return [...state.pending.entries()]
      .filter(([, pending]) => pending.idleMs >= Number(minIdleMs))
      .slice(0, count)
      .map(([id, pending]) => [id, pending.consumer, pending.idleMs, pending.deliveries]);
  }

  async xclaim(
    key: string,
    group: string,
    consumer: string,
    minIdleMs: number,
    ...ids: string[]
  ): Promise<any[]> {
    this.guard('xclaim');
    const state = this.groups.get(key)?.get(group);
    if (!state) return [];
    const streamEntries = new Map((this.streams.get(key) ?? []).map((entry) => [entry.id, entry]));
    const claimed: any[] = [];
    for (const id of ids.map(String)) {
      const pending = state.pending.get(id);
      const entry = streamEntries.get(id);
      if (!pending || !entry || pending.idleMs < Number(minIdleMs)) continue;
      pending.consumer = consumer;
      pending.deliveries += 1;
      claimed.push([id, [...entry.fields]]);
    }
    return claimed;
  }

  setPendingIdle(key: string, group: string, id: string, idleMs: number): void {
    const pending = this.groups.get(key)?.get(group)?.pending.get(id);
    if (pending) pending.idleMs = idleMs;
  }

  pendingIds(key: string, group: string): string[] {
    return [...(this.groups.get(key)?.get(group)?.pending.keys() ?? [])];
  }
}
