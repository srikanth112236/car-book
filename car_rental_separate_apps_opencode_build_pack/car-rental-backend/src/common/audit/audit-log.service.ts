import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import * as crypto from 'crypto';
import { AuditLog, AuditLogDocument } from '../schemas/audit-log.schema';
import { withAuditCompanyLock } from './audit-lock';

/**
 * Serialize appends per company across every AuditLogService instance in this
 * process. Keeping the queue module-scoped avoids forked chains when multiple
 * module instances/injectors write concurrently.
 */
const auditWriteQueues = new Map<string, Promise<void>>();

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);
  constructor(
    @InjectModel(AuditLog.name) private model: Model<AuditLogDocument>,
    @InjectConnection() private readonly connection: Connection,
  ) {}

  private buildSearchText(entry: {
    action?: string;
    entity?: string;
    entityId?: string;
    before?: any;
    after?: any;
  }) {
    const parts: string[] = [entry.action, entry.entity, entry.entityId]
      .filter(Boolean)
      .map(String);
    for (const value of [entry.before, entry.after]) {
      if (!value || typeof value !== 'object') continue;
      for (const [key, item] of Object.entries(value)) {
        if (/^\$|^_/.test(key) || key === 'passwordHash' || key === 'token') continue;
        if (item === undefined || item === null) continue;
        if (typeof item === 'object') {
          try {
            parts.push(`${key}: ${JSON.stringify(item).slice(0, 400)}`);
          } catch {
            /* ignore */
          }
        } else {
          parts.push(`${key}: ${String(item).slice(0, 200)}`);
        }
      }
    }
    return parts.join(' ').slice(0, 6000);
  }

  async list(
    companyId: string,
    query: { page?: string; limit?: string; action?: string; entity?: string; search?: string; branchId?: string; actorId?: string; from?: string; to?: string } = {},
    scope?: { branchIds?: string[]; allBranches?: boolean },
  ) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    const filter: any = { companyId };
    if (query.branchId && query.branchId !== 'all') filter.branchId = query.branchId;
    else if (scope && !scope.allBranches && scope.branchIds?.length) filter.branchId = { $in: scope.branchIds };
    if (query.actorId) filter.actorId = String(query.actorId);
    if (query.action) filter.action = { $regex: String(query.action).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    if (query.entity) filter.entity = query.entity;
    // Request-level log lines (http.get/post/...) are engineering noise for a
    // tenant-facing change history. Keep only real business changes.
    filter.$and = [{ action: { $not: /^http\./ } }];
    if (query.search) {
      const rx = new RegExp(String(query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const matchedUsers = await this.connection.db
        .collection('users')
        .find({ $or: [{ name: rx }, { email: rx }] })
        .project({ _id: 1 })
        .limit(200)
        .toArray();
      const actorIds = matchedUsers.map((row: any) => String(row._id));
      filter.$or = [
        { action: rx },
        { entity: rx },
        { entityId: rx },
        { searchText: rx },
        ...(actorIds.length ? [{ actorId: { $in: actorIds } }] : []),
      ];
    }
    if (query.from || query.to) {
      filter.at = {};
      if (query.from) {
        filter.at.$gte = new Date(String(query.from).includes('T') ? query.from : `${query.from}T00:00:00.000Z`);
      }
      if (query.to) {
        filter.at.$lte = new Date(String(query.to).includes('T') ? query.to : `${query.to}T23:59:59.999Z`);
      }
    }
    const [items, total] = await Promise.all([
      this.model.find(filter).sort({ at: -1, createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.model.countDocuments(filter),
    ]);
    return { data: items, meta: { total, page, limit, pages: Math.ceil(total / limit) } };
  }

  async exportCsv(
    companyId: string,
    query: { branchId?: string; actorId?: string; action?: string; entity?: string; search?: string; from?: string; to?: string } = {},
    scope?: { branchIds?: string[]; allBranches?: boolean },
  ) {
    const filter: any = { companyId, hash: { $exists: true } };
    if (query.branchId && query.branchId !== 'all') filter.branchId = query.branchId;
    else if (scope && !scope.allBranches && scope.branchIds?.length) filter.branchId = { $in: scope.branchIds };
    if (query.actorId) filter.actorId = String(query.actorId);
    if (query.action) filter.action = { $regex: String(query.action).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    if (query.entity) filter.entity = query.entity;
    filter.$and = [{ action: { $not: /^http\./ } }];
    if (query.search) {
      const rx = new RegExp(String(query.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ action: rx }, { entity: rx }, { entityId: rx }, { searchText: rx }];
    }
    if (query.from || query.to) {
      filter.at = {};
      if (query.from) {
        filter.at.$gte = new Date(String(query.from).includes('T') ? query.from : `${query.from}T00:00:00.000Z`);
      }
      if (query.to) {
        filter.at.$lte = new Date(String(query.to).includes('T') ? query.to : `${query.to}T23:59:59.999Z`);
      }
    }
    const rows: any[] = await this.model.find(filter).sort({ at: 1, createdAt: 1, _id: 1 }).limit(50_000).lean();
    const escape = (value: any) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const header = [
      'at',
      'actorId',
      'action',
      'entity',
      'entityId',
      'before',
      'after',
      'hash',
      'previousHash',
      'legacyHash',
    ];
    const lines = [header.join(',')];
    for (const row of rows) {
      lines.push(
        [
          row.at || row.createdAt,
          row.actorId,
          row.action,
          row.entity,
          row.entityId,
          JSON.stringify(row.before ?? null),
          JSON.stringify(row.after ?? null),
          row.hash,
          row.previousHash,
          row.legacyHash,
        ]
          .map(escape)
          .join(','),
      );
    }
    return { rows: rows.length, csv: lines.join('\r\n') };
  }

  async verifyChainComplete(companyId: string) {
    const startedAt = new Date();
    const cursor = this.model
      .find({ companyId, hash: { $exists: true } })
      .sort({ createdAt: 1, _id: 1 })
      .lean()
      .cursor();
    let previousHash: string | null = null;
    let checked = 0;
    let firstHash: string | null = null;
    for await (const row of cursor as any) {
      if (checked === 0) {
        previousHash = row.previousHash || null;
        firstHash = row.previousHash || null;
      }
      const canonical = JSON.stringify({
        companyId: row.companyId,
        branchId: row.branchId,
        actorId: row.actorId,
        action: row.action,
        entity: row.entity,
        entityId: row.entityId,
        before: row.before,
        after: row.after,
        at: new Date(row.at).toISOString(),
        previousHash: row.previousHash || null,
      });
      const expected = crypto.createHash('sha256').update(canonical).digest('hex');
      if (row.hash !== expected) {
        return { valid: false, checked, brokenAt: String(row._id), reason: 'content-hash', firstHash, lastHash: previousHash };
      }
      if (checked > 0 && (row.previousHash || null) !== previousHash) {
        return { valid: false, checked, brokenAt: String(row._id), reason: 'chain-link', firstHash, lastHash: previousHash };
      }
      previousHash = row.hash;
      checked += 1;
    }
    return {
      valid: true,
      checked,
      firstHash,
      lastHash: previousHash,
      durationMs: Date.now() - startedAt.getTime(),
    };
  }

  async verifyAndStore(companyId: string) {
    const result = await this.verifyChainComplete(companyId);
    await this.connection.db.collection('audit_chain_checks').updateOne(
      { companyId },
      {
        $set: {
          companyId,
          ...result,
          checkedAt: new Date(),
        },
        // A later valid check must not keep advertising the previous break.
        ...(result.valid ? { $unset: { brokenAt: '', reason: '' } } : {}),
      },
      { upsert: true },
    );
    return result;
  }

  async verificationStatus(companyId: string) {
    return (
      (await this.connection.db.collection('audit_chain_checks').findOne({ companyId })) || {
        valid: null,
        checked: 0,
        checkedAt: null,
      }
    );
  }

  async verifyAllCompanies() {
    const companies: string[] = await this.model.distinct('companyId', { hash: { $exists: true } });
    const results = [];
    for (const companyId of companies) {
      const result = await this.verifyAndStore(companyId);
      results.push({ companyId, ...result });
      if (!result.valid) {
        this.logger.error(`Audit chain invalid for ${companyId} at ${result.brokenAt}`);
      }
    }
    return results;
  }

  async createManifest(
    companyId: string,
    query: { from?: string; to?: string } = {},
    scope?: { branchIds?: string[]; allBranches?: boolean },
  ) {
    const filter: any = { companyId, hash: { $exists: true } };
    if (scope && !scope.allBranches && scope.branchIds?.length) filter.branchId = { $in: scope.branchIds };
    if (query.from || query.to) {
      filter.at = {};
      if (query.from) {
        filter.at.$gte = new Date(String(query.from).includes('T') ? query.from : `${query.from}T00:00:00.000Z`);
      }
      if (query.to) {
        filter.at.$lte = new Date(String(query.to).includes('T') ? query.to : `${query.to}T23:59:59.999Z`);
      }
    }
    const rows: any[] = await this.model
      .find(filter)
      .sort({ at: 1, createdAt: 1, _id: 1 })
      .select('hash previousHash at')
      .lean();
    const payload = {
      companyId,
      generatedAt: new Date().toISOString(),
      from: query.from || null,
      to: query.to || null,
      rowCount: rows.length,
      firstHash: rows[0]?.previousHash || null,
      lastHash: rows[rows.length - 1]?.hash || null,
      firstAt: rows[0]?.at || null,
      lastAt: rows[rows.length - 1]?.at || null,
    };
    const canonical = JSON.stringify(payload);
    const digest = crypto.createHash('sha256').update(canonical).digest('hex');
    const secret =
      process.env.AUDIT_MANIFEST_SECRET ||
      process.env.MEDIA_SIGNING_SECRET ||
      'development-audit-manifest-secret';
    const signature = crypto.createHmac('sha256', secret).update(canonical).digest('hex');
    const manifest = { ...payload, digest, signature, algorithm: 'HMAC-SHA256' };
    await this.connection.db.collection('audit_manifests').insertOne({
      ...manifest,
      createdAt: new Date(),
    });
    return manifest;
  }

  async latestManifest(companyId: string) {
    return this.connection.db.collection('audit_manifests').findOne(
      { companyId },
      { sort: { createdAt: -1 } },
    );
  }

  async verifyChain(companyId: string, limit = 1000) {
    const rows: any[] = await this.model
      .find({ companyId, hash: { $exists: true } })
      .sort({ createdAt: 1, _id: 1 })
      .limit(Math.min(Math.max(limit, 1), 5000))
      .lean();
    // The first row in a bounded window may have a predecessor outside the
    // window. Its own hash is still verifiable; use its previousHash as the
    // anchor and require every following link to match.
    let previousHash: string | null = rows.length ? rows[0].previousHash || null : null;
    const anchorHash = previousHash;
    let checked = 0;
    for (const row of rows) {
      const canonical = JSON.stringify({
        companyId: row.companyId,
        branchId: row.branchId,
        actorId: row.actorId,
        action: row.action,
        entity: row.entity,
        entityId: row.entityId,
        before: row.before,
        after: row.after,
        at: new Date(row.at).toISOString(),
        previousHash: row.previousHash || null,
      });
      const expected = crypto.createHash('sha256').update(canonical).digest('hex');
      if (row.hash !== expected) {
        return { valid: false, checked, brokenAt: String(row._id), reason: 'content-hash', expected, actual: row.hash, anchorHash };
      }
      if (checked > 0 && (row.previousHash || null) !== previousHash) {
        return {
          valid: false,
          checked,
          brokenAt: String(row._id),
          reason: 'chain-link',
          expected: previousHash,
          actual: row.previousHash || null,
          anchorHash,
        };
      }
      previousHash = row.hash;
      checked++;
    }
    return {
      valid: true,
      checked,
      anchorHash: rows.length ? rows[0].previousHash || null : null,
      legacyRowsExcluded: true,
    };
  }

  // Serialize appends per company within this process: concurrent writes that
  // read the same previous hash would fork the chain (second writer's
  // previousHash no longer points at its predecessor). The queue lives at
  // module scope so separate service instances share it. Multi-replica races
  // still need a Mongo named lock.
  /** Append-only write. Never update existing entries. */
  async write(entry: {
    companyId: string;
    branchId?: string;
    actorId?: string;
    action: string;
    entity?: string;
    entityId?: string;
    before?: any;
    after?: any;
  }): Promise<void> {
    const prior = auditWriteQueues.get(entry.companyId) ?? Promise.resolve();
    const task = prior.then(
      () => this.writeEntry(entry),
      () => this.writeEntry(entry),
    );
    auditWriteQueues.set(entry.companyId, task);
    try {
      await task;
    } finally {
      if (auditWriteQueues.get(entry.companyId) === task) auditWriteQueues.delete(entry.companyId);
    }
  }

  private async writeEntry(entry: {
    companyId: string;
    branchId?: string;
    actorId?: string;
    action: string;
    entity?: string;
    entityId?: string;
    before?: any;
    after?: any;
  }): Promise<void> {
    try {
      await withAuditCompanyLock(this.connection, entry.companyId, async () => {
        // Previous must be the latest *hashed* row: legacy/http rows without a
        // hash are excluded from the chain, so linking to one breaks verify.
        const previous: any = await this.model
          .findOne({ companyId: entry.companyId, hash: { $exists: true } })
          .sort({ createdAt: -1, _id: -1 })
          .select('hash')
          .lean();
        const at = new Date();
        const created: any = await this.model.create({
          companyId: entry.companyId,
          branchId: entry.branchId ?? entry.after?.branchId ?? entry.before?.branchId,
          actorId: entry.actorId,
          action: entry.action,
          entity: entry.entity,
          entityId: entry.entityId ? String(entry.entityId) : undefined,
          before: entry.before,
          after: entry.after,
          searchText: this.buildSearchText(entry),
          at,
          previousHash: previous?.hash,
        });
        // Hash the STORED form, not the in-memory payload: Mongoose/BSON storage
        // normalizes nested objects (e.g. empty {} values are dropped), so hashing
        // pre-storage content makes verifyChainComplete recompute a different
        // digest and report a false content-hash break. Re-read, hash exactly as
        // verify does, then stamp the hash (still inside the per-company queue).
        const stored: any = await this.model.findById(created._id).lean();
        if (stored) {
          const canonical = JSON.stringify({
            companyId: stored.companyId,
            branchId: stored.branchId,
            actorId: stored.actorId,
            action: stored.action,
            entity: stored.entity,
            entityId: stored.entityId,
            before: stored.before,
            after: stored.after,
            at: new Date(stored.at).toISOString(),
            previousHash: stored.previousHash || null,
          });
          const hash = crypto.createHash('sha256').update(canonical).digest('hex');
          await this.model.updateOne({ _id: stored._id }, { $set: { hash } });
        }
      });
    } catch (e: any) {
      this.logger.warn(`audit write failed: ${e?.message}`);
    }
  }
}
