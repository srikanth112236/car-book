import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { Model } from 'mongoose';
import { resolveRideIdempotencyTtlHours } from '../schemas/rides-index-manifest';
import {
  buildRideRequestScope,
  hashRideIdempotencyKey,
  hashRideRequestPayload,
  normalizeRideIdempotencyKey,
  resolveRideIdempotencyLeaseSeconds,
  resolveRideIdempotencyWaitMs,
  sanitizeRideIdempotencyBody,
} from './ride-idempotency.rules';
import {
  RideIdempotencyRecord,
  RideIdempotencyRecordDocument,
} from './schemas/ride-idempotency-record.schema';

export interface BeginRideIdempotencyInput {
  scope?: string;
  method?: string;
  path?: string;
  key: string;
  requestHash?: string;
  query?: unknown;
  body?: unknown;
  companyId?: string;
  actorId?: string;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export interface RideIdempotencyBeginResult {
  keyHash: string;
  owner: boolean;
  replayed: boolean;
  leaseToken?: string;
  statusCode?: number;
  body?: any;
  isError?: boolean;
}

export interface CompleteRideIdempotencyInput {
  keyHash: string;
  leaseToken: string;
  statusCode: number;
  body: any;
  isError?: boolean;
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Idempotency storage/replay engine for rides mutations (collection
 * `ride_idempotency_keys`, TTL from RIDE_IDEMPOTENCY_TTL_HOURS).
 * - first request claims the key with a lease and executes;
 * - duplicate same payload/scope replays stored status/body/isError;
 * - same key + different payload/scope -> 409 IDEMPOTENCY_KEY_REUSED;
 * - concurrent duplicate -> waits up to waitMs, then 409 IDEMPOTENCY_IN_PROGRESS;
 * - stale lease/expired record can be taken over atomically.
 */
@Injectable()
export class RideIdempotencyService {
  constructor(
    @InjectModel(RideIdempotencyRecord.name)
    private readonly records: Model<RideIdempotencyRecordDocument>,
  ) {}

  async begin(input: BeginRideIdempotencyInput): Promise<RideIdempotencyBeginResult> {
    const key = normalizeRideIdempotencyKey(input.key);
    const env = input.env ?? process.env;
    const now = input.now ?? new Date();
    const ttlHours = resolveRideIdempotencyTtlHours(env);
    const leaseSeconds = resolveRideIdempotencyLeaseSeconds(env);
    const waitMs = resolveRideIdempotencyWaitMs(env);
    const scope =
      input.scope ??
      buildRideRequestScope({
        method: input.method ?? 'POST',
        path: input.path ?? '/',
        companyId: input.companyId,
        actorId: input.actorId,
      });
    const requestHash =
      input.requestHash ?? hashRideRequestPayload({ query: input.query ?? {}, body: input.body ?? null });
    const keyHash = hashRideIdempotencyKey(scope, key);
    const leaseToken = randomUUID();
    const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000);
    const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);
    const deadline = Date.now() + waitMs;
    const maxAttempts = waitMs > 0 ? Math.ceil(waitMs / 25) + 5 : 4;

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const existing: any = await this.records.findOne({ keyHash }).lean();
      if (!existing) {
        try {
          await this.records.create({
            scope,
            keyHash,
            requestHash,
            method: input.method,
            path: input.path,
            companyId: input.companyId,
            actorId: input.actorId,
            status: 'in_progress',
            leaseToken,
            leaseExpiresAt,
            expiresAt,
          });
          return { keyHash, owner: true, replayed: false, leaseToken };
        } catch (error: any) {
          if (error?.code === 11000) continue;
          throw error;
        }
      }

      const existingExpires = existing.expiresAt ? new Date(existing.expiresAt).getTime() : 0;
      if (existing.status === 'completed' && existingExpires > now.getTime()) {
        if (existing.requestHash !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_KEY_REUSED',
            message: 'Idempotency-Key was already used with a different request payload or scope',
          });
        }
        return {
          keyHash,
          owner: false,
          replayed: true,
          statusCode: existing.statusCode,
          body: existing.body ?? null,
          isError: Boolean(existing.isError),
        };
      }

      const existingLease = existing.leaseExpiresAt ? new Date(existing.leaseExpiresAt).getTime() : 0;
      if (existing.status === 'in_progress' && existingLease > now.getTime()) {
        if (Date.now() >= deadline) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_IN_PROGRESS',
            message: 'A request with this Idempotency-Key is still in progress',
          });
        }
        await sleep(waitMs > 0 ? Math.min(50, Math.max(10, waitMs)) : 10);
        continue;
      }

      const filter: Record<string, any> = { keyHash };
      if (existing.status === 'in_progress') filter.leaseToken = existing.leaseToken ?? null;
      else filter.status = 'completed';
      const taken: any = await this.records
        .findOneAndUpdate(
          filter,
          {
            $set: {
              requestHash,
              method: input.method,
              path: input.path,
              companyId: input.companyId,
              actorId: input.actorId,
              status: 'in_progress',
              leaseToken,
              leaseExpiresAt,
              expiresAt,
              statusCode: null,
              body: null,
              isError: false,
            },
          },
          { new: true },
        )
        .lean();
      if (taken) return { keyHash, owner: true, replayed: false, leaseToken };
    }
    throw new ConflictException({
      code: 'IDEMPOTENCY_IN_PROGRESS',
      message: 'A request with this Idempotency-Key is still in progress',
    });
  }

  async complete(input: CompleteRideIdempotencyInput): Promise<boolean> {
    const env = input.env ?? process.env;
    const now = input.now ?? new Date();
    const ttlHours = resolveRideIdempotencyTtlHours(env);
    const expiresAt = new Date(now.getTime() + ttlHours * 3600 * 1000);
    const updated: any = await this.records
      .findOneAndUpdate(
        { keyHash: input.keyHash, leaseToken: input.leaseToken, status: 'in_progress' },
        {
          $set: {
            status: 'completed',
            statusCode: input.statusCode,
            body: sanitizeRideIdempotencyBody(input.body),
            isError: Boolean(input.isError),
            expiresAt,
          },
        },
        { new: true },
      )
      .lean();
    return Boolean(updated);
  }

  async release(input: { keyHash: string; leaseToken: string }): Promise<boolean> {
    const result: any = await this.records.deleteOne({
      keyHash: input.keyHash,
      leaseToken: input.leaseToken,
      status: 'in_progress',
    });
    return Number(result?.deletedCount ?? 0) > 0;
  }
}
