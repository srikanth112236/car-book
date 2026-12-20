import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import * as crypto from 'crypto';
import { randomUUID } from 'crypto';
import { Model } from 'mongoose';
import {
  DELIVERY_IDEMPOTENCY_KEY_PATTERN,
  DELIVERY_IDEMPOTENCY_TTL_HOURS,
} from '../contracts/contract-headers';
import {
  DeliveryIdempotencyRecord,
  DeliveryIdempotencyRecordDocument,
} from './schemas/delivery-idempotency-record.schema';

export const DELIVERY_IDEMPOTENCY_KEY_ERROR =
  'Idempotency-Key header is required (8-128 chars: letters, digits, . _ : -)';

const KEY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

export const DELIVERY_IDEMPOTENCY_DEFAULT_TTL_SECONDS = DELIVERY_IDEMPOTENCY_TTL_HOURS * 3600;
export const DELIVERY_IDEMPOTENCY_MIN_TTL_SECONDS = 60;
export const DELIVERY_IDEMPOTENCY_MAX_TTL_SECONDS = 7 * 24 * 3600;
export const DELIVERY_IDEMPOTENCY_DEFAULT_LEASE_SECONDS = 60;
export const DELIVERY_IDEMPOTENCY_MIN_LEASE_SECONDS = 5;
export const DELIVERY_IDEMPOTENCY_MAX_LEASE_SECONDS = 600;
export const DELIVERY_IDEMPOTENCY_DEFAULT_WAIT_MS = 3000;
export const DELIVERY_IDEMPOTENCY_MAX_WAIT_MS = 10_000;

function parseIntEnv(raw: unknown, fallback: number): number {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function resolveIdempotencyTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    parseIntEnv(env.DELIVERY_IDEMPOTENCY_TTL_SECONDS, DELIVERY_IDEMPOTENCY_DEFAULT_TTL_SECONDS),
    DELIVERY_IDEMPOTENCY_MIN_TTL_SECONDS,
    DELIVERY_IDEMPOTENCY_MAX_TTL_SECONDS,
  );
}

export function resolveIdempotencyLeaseSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    parseIntEnv(env.DELIVERY_IDEMPOTENCY_LEASE_SECONDS, DELIVERY_IDEMPOTENCY_DEFAULT_LEASE_SECONDS),
    DELIVERY_IDEMPOTENCY_MIN_LEASE_SECONDS,
    DELIVERY_IDEMPOTENCY_MAX_LEASE_SECONDS,
  );
}

export function resolveIdempotencyWaitMs(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    parseIntEnv(env.DELIVERY_IDEMPOTENCY_WAIT_MS, DELIVERY_IDEMPOTENCY_DEFAULT_WAIT_MS),
    0,
    DELIVERY_IDEMPOTENCY_MAX_WAIT_MS,
  );
}

export function normalizeDeliveryIdempotencyKey(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || !KEY_RE.test(value)) {
    throw new BadRequestException(DELIVERY_IDEMPOTENCY_KEY_ERROR);
  }
  return value;
}

/** Deterministic JSON serialization (sorted keys, undefined omitted). */
export function stableStringify(value: any): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined && typeof value[key] !== 'function')
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

export function hashDeliveryRequestPayload(payload: unknown): string {
  return crypto.createHash('sha256').update(stableStringify(payload ?? null)).digest('hex');
}

export function hashDeliveryIdempotencyKey(scope: string, key: string): string {
  return crypto.createHash('sha256').update(`${scope}:${key}`).digest('hex');
}

export function buildDeliveryRequestScope(input: {
  method: string;
  path: string;
  companyId?: string;
  actorId?: string;
}): string {
  const method = String(input.method || 'POST').trim().toUpperCase();
  const rawPath = String(input.path || '').split('?')[0].replace(/\/+$/, '') || '/';
  const bits = [`${method} ${rawPath}`];
  if (input.companyId) bits.push(`company:${String(input.companyId).trim()}`);
  if (input.actorId) bits.push(`actor:${String(input.actorId).trim()}`);
  return bits.join('|');
}

function sanitizeResponseBody(body: any): any {
  if (body === undefined || body === null) return null;
  try {
    return JSON.parse(JSON.stringify(body));
  } catch {
    return String(body);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BeginIdempotencyInput {
  scope: string;
  key: string;
  requestHash: string;
  method?: string;
  path?: string;
  companyId?: string;
  actorId?: string;
  ttlSeconds?: number;
  leaseSeconds?: number;
  waitMs?: number;
  now?: Date;
}

export interface IdempotencyBeginResult {
  keyHash: string;
  owner: boolean;
  replayed: boolean;
  leaseToken?: string;
  statusCode?: number;
  body?: any;
  isError?: boolean;
}

export interface CompleteIdempotencyInput {
  keyHash: string;
  leaseToken: string;
  statusCode: number;
  body: any;
  isError?: boolean;
}

/**
 * Idempotency storage + replay engine (Chunk 2.6).
 *
 * Lifecycle:
 *  - `begin` atomically reserves `keyHash` (unique index) with an in-progress
 *    lease. Duplicate requests wait briefly for the owner to complete and then
 *    receive the stored response; same key with a different payload/scope is
 *    rejected with 409 `IDEMPOTENCY_KEY_REUSED`; a still-running owner after
 *    the wait budget yields 409 `IDEMPOTENCY_IN_PROGRESS`.
 *  - `complete` stores success or deterministic 4xx responses for replay.
 *  - `release` drops the reservation so 5xx/unknown failures can be retried.
 *  - expired rows (`expiresAt <= now`) are treated as absent and may be
 *    replaced; a TTL index also purges them in MongoDB.
 */
@Injectable()
export class DeliveryIdempotencyService {
  /** Poll interval while waiting on another in-flight request. */
  protected pollIntervalMs = 25;

  constructor(
    @InjectModel(DeliveryIdempotencyRecord.name)
    private readonly records: Model<DeliveryIdempotencyRecordDocument>,
  ) {}

  hashKey(scope: string, key: string): string {
    return hashDeliveryIdempotencyKey(scope, key);
  }

  private async tryReserve(record: Record<string, any>): Promise<boolean> {
    try {
      await this.records.create(record);
      return true;
    } catch (err: any) {
      if (err?.code === 11000) return false;
      throw err;
    }
  }

  async begin(input: BeginIdempotencyInput): Promise<IdempotencyBeginResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Idempotency input is required');
    const key = normalizeDeliveryIdempotencyKey(input.key);
    const scope = String(input.scope || '').trim();
    if (!scope) throw new BadRequestException('Idempotency scope is required');
    const requestHash = String(input.requestHash || '').trim();
    if (!requestHash) throw new BadRequestException('requestHash is required');
    const keyHash = this.hashKey(scope, key);
    const ttlSeconds = clamp(
      Number(input.ttlSeconds ?? resolveIdempotencyTtlSeconds()),
      DELIVERY_IDEMPOTENCY_MIN_TTL_SECONDS,
      DELIVERY_IDEMPOTENCY_MAX_TTL_SECONDS,
    );
    const leaseSeconds = clamp(
      Number(input.leaseSeconds ?? resolveIdempotencyLeaseSeconds()),
      DELIVERY_IDEMPOTENCY_MIN_LEASE_SECONDS,
      DELIVERY_IDEMPOTENCY_MAX_LEASE_SECONDS,
    );
    const waitMs = clamp(
      Number(input.waitMs ?? resolveIdempotencyWaitMs()),
      0,
      DELIVERY_IDEMPOTENCY_MAX_WAIT_MS,
    );
    const leaseMs = leaseSeconds * 1000;
    const realStart = Date.now();
    const baseNow = input.now instanceof Date ? input.now.getTime() : realStart;
    const nowDate = () => new Date(baseNow + (Date.now() - realStart));
    const deadlineMs = baseNow + waitMs;

    const buildRecord = (token: string, at: Date) => ({
      keyHash,
      scope,
      requestHash,
      ...(input.method ? { method: input.method } : {}),
      ...(input.path ? { path: input.path } : {}),
      ...(input.companyId ? { companyId: input.companyId } : {}),
      ...(input.actorId ? { actorId: input.actorId } : {}),
      status: 'in_progress',
      isError: false,
      leaseToken: token,
      leaseExpiresAt: new Date(at.getTime() + leaseMs),
      expiresAt: new Date(at.getTime() + ttlSeconds * 1000),
    });

    let token = randomUUID();
    const firstAt = input.now instanceof Date ? new Date(input.now.getTime()) : nowDate();
    if (await this.tryReserve(buildRecord(token, firstAt))) {
      return { keyHash, owner: true, replayed: false, leaseToken: token };
    }

    // A record already exists for this key hash: replay, wait, take over or reject.
    for (;;) {
      const existing: any = await this.records.findOne({ keyHash }).lean();
      const now = nowDate();
      if (!existing) {
        token = randomUUID();
        if (await this.tryReserve(buildRecord(token, now))) {
          return { keyHash, owner: true, replayed: false, leaseToken: token };
        }
        continue;
      }
      const expiresAtMs =
        existing.expiresAt instanceof Date ? existing.expiresAt.getTime() : new Date(existing.expiresAt).getTime();
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now.getTime()) {
        await this.records.deleteOne({ keyHash, expiresAt: { $lte: now } });
        token = randomUUID();
        if (await this.tryReserve(buildRecord(token, now))) {
          return { keyHash, owner: true, replayed: false, leaseToken: token };
        }
        continue;
      }
      if (existing.scope !== scope || existing.requestHash !== requestHash) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'Idempotency-Key was already used with a different request payload or scope',
          statusCode: 409,
        });
      }
      if (existing.status === 'completed') {
        return {
          keyHash,
          owner: false,
          replayed: true,
          statusCode: Number(existing.statusCode ?? 200),
          body: existing.responseBody ?? null,
          isError: Boolean(existing.isError || Number(existing.statusCode ?? 200) >= 400),
        };
      }
      const leaseExpiresAtMs =
        existing.leaseExpiresAt instanceof Date
          ? existing.leaseExpiresAt.getTime()
          : new Date(existing.leaseExpiresAt).getTime();
      if (!Number.isFinite(leaseExpiresAtMs) || leaseExpiresAtMs <= now.getTime()) {
        // Stale owner (crashed pod / abandoned request): atomically steal the lease.
        const claimToken = randomUUID();
        const claimed: any = await this.records.findOneAndUpdate(
          { keyHash, status: 'in_progress', leaseExpiresAt: { $lte: now } },
          {
            $set: {
              leaseToken: claimToken,
              leaseExpiresAt: new Date(now.getTime() + leaseMs),
              updatedAt: now,
            },
          },
          { new: true },
        );
        if (claimed) {
          return { keyHash, owner: true, replayed: false, leaseToken: claimToken };
        }
        continue;
      }
      if (now.getTime() >= deadlineMs) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_IN_PROGRESS',
          message: 'A request with this Idempotency-Key is still in progress; retry shortly',
          statusCode: 409,
        });
      }
      const remaining = Math.max(1, deadlineMs - now.getTime());
      await sleep(Math.min(this.pollIntervalMs, remaining));
    }
  }

  async complete(input: CompleteIdempotencyInput): Promise<boolean> {
    if (!input?.keyHash || !input?.leaseToken) {
      throw new BadRequestException('keyHash and leaseToken are required');
    }
    const now = new Date();
    const statusCode = Number(input.statusCode) || 200;
    const res: any = await this.records.updateOne(
      { keyHash: input.keyHash, leaseToken: input.leaseToken, status: 'in_progress' },
      {
        $set: {
          status: 'completed',
          statusCode,
          responseBody: sanitizeResponseBody(input.body),
          isError: Boolean(input.isError ?? statusCode >= 400),
          completedAt: now,
          leaseExpiresAt: new Date(0),
          updatedAt: now,
        },
        $unset: { leaseToken: 1 },
      },
    );
    return Number(res?.matchedCount ?? res?.modifiedCount ?? 0) > 0;
  }

  async release(input: { keyHash: string; leaseToken: string }): Promise<boolean> {
    if (!input?.keyHash || !input?.leaseToken) return false;
    const res: any = await this.records.deleteOne({
      keyHash: input.keyHash,
      leaseToken: input.leaseToken,
      status: 'in_progress',
    });
    return Number(res?.deletedCount ?? 0) > 0;
  }

  async pruneExpired(now: Date = new Date()): Promise<number> {
    const res: any = await this.records.deleteMany({ expiresAt: { $lte: now } });
    return Number(res?.deletedCount ?? 0);
  }

  async findReplay(key: string, scope: string): Promise<any> {
    const keyHash = this.hashKey(scope, normalizeDeliveryIdempotencyKey(key));
    return this.records.findOne({ keyHash }).lean();
  }
}
