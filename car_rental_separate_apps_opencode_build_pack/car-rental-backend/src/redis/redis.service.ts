import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import { applyTenantCacheInvalidation, registerTenantCachePublisher } from '../common/security/tenant-cache';
import { registerRoleCachePublisher, roleCache } from '../common/security/role-cache';
import {
  applyPrincipalCacheInvalidation,
  PRINCIPAL_CACHE_INVALIDATE_CHANNEL,
  registerPrincipalCacheRedisClient,
  subscribePrincipalCacheInvalidation,
} from '../common/security/principal-status-check';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client: Redis | null = null;
  private subClient: Redis | null = null;
  private readonly logger = new Logger(RedisService.name);
  private url = 'redis://localhost:6379';
  private cacheInvalidationBound = false;
  public ready = false;

  constructor(private config: ConfigService) {}

  async onModuleInit() {
    const url = this.config.get<string>('app.redisUrl') ?? 'redis://localhost:6379';
    this.url = url;
    try {
      this.client = new Redis(url, {
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        lazyConnect: true,
        // Never spam/reconnect forever in local dev when Redis is absent.
        // A single failed attempt leaves the app in "cache/queue disabled"
        // mode, which is the documented behaviour.
        retryStrategy: () => null,
        reconnectOnError: () => false,
        enableOfflineQueue: false,
      });
      // Attach the listener BEFORE connecting so the initial failure is handled.
      this.client.on('error', (e) => {
        if (this.ready) this.logger.warn(`Redis error: ${e.message}`);
      });
      this.client.on('ready', () => {
        this.ready = true;
        // Phase 5 harden: never log the URL (may embed a password) — redact credentials.
        const redacted = url.replace(/\/\/([^/@]+)@/, '//***@');
        this.logger.log(`Redis connected: ${redacted}`);
        void this.enableCacheInvalidation();
      });
      this.client.on('message', (channel, message) => {
        if (channel === 'tenant-cache-invalidate') {
          applyTenantCacheInvalidation(message === '*' ? undefined : String(message));
        }
        if (channel === 'role-cache-invalidate') roleCache.clear();
        if (channel === PRINCIPAL_CACHE_INVALIDATE_CHANNEL) applyPrincipalCacheInvalidation(message);
      });
      await this.client.connect().catch(() => null);
      if (this.client.status === 'ready' || this.client.status === 'connect') {
        this.ready = true;
        const redacted = url.replace(/\/\/([^/@]+)@/, '//***@');
        this.logger.log(`Redis connected: ${redacted}`);
        await this.enableCacheInvalidation();
      } else {
        this.logger.warn('Redis unavailable - continuing without cache/queue');
      }
    } catch {
      // Phase 5 harden: do not include connection string (may contain password) in warning.
      this.logger.warn('Redis unavailable - continuing without cache/queue');
    }
  }

  private async enableCacheInvalidation() {
    if (!this.client || this.cacheInvalidationBound) return;
    this.cacheInvalidationBound = true;
    try {
      const sub = this.client.duplicate();
      sub.on('error', (e) => {
        if (this.ready) this.logger.warn(`Redis sub error: ${e.message}`);
      });
      sub.on('message', (channel, message) => {
        if (channel === 'tenant-cache-invalidate') {
          applyTenantCacheInvalidation(message === '*' ? undefined : String(message));
        }
        if (channel === 'role-cache-invalidate') roleCache.clear();
        if (channel === PRINCIPAL_CACHE_INVALIDATE_CHANNEL) applyPrincipalCacheInvalidation(message);
      });
      await sub.connect().catch(() => null);
      await sub
        .subscribe('tenant-cache-invalidate', 'role-cache-invalidate')
        .catch(() => null);
      await subscribePrincipalCacheInvalidation(sub);
      this.subClient = sub;
    } catch {
      this.logger.warn('Redis subscriber unavailable; cache invalidation running locally');
    }
    registerPrincipalCacheRedisClient(this.client);
    registerTenantCachePublisher((companyId) => {
      void this.client?.publish('tenant-cache-invalidate', companyId ? String(companyId) : '*').catch(() => null);
    });
    registerRoleCachePublisher(() => {
      void this.client?.publish('role-cache-invalidate', '1').catch(() => null);
    });
  }

  async onModuleDestroy() {
    try {
      await this.subClient?.quit();
    } catch {
      /* ignore */
    }
    try {
      await this.client?.quit();
    } catch {
      /* ignore */
    }
  }

  getClient(): Redis | null {
    return this.ready ? this.client : null;
  }

  async ping(): Promise<string> {
    if (!this.client || !this.ready) return 'disabled';
    try {
      return await this.client.ping();
    } catch {
      return 'unreachable';
    }
  }

  /**
   * BullMQ creates its own blocking connections. Give it explicit options
   * instead of the shared cache client, which must keep short command retries.
   */
  connectionOptions(redisUrl?: string): Record<string, any> {
    const parsed = new URL(redisUrl || this.url);
    const options: Record<string, any> = {
      host: parsed.hostname || 'localhost',
      port: Number(parsed.port || 6379),
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      enableOfflineQueue: true,
    };
    if (parsed.username) options.username = decodeURIComponent(parsed.username);
    if (parsed.password) options.password = decodeURIComponent(parsed.password);
    if (parsed.protocol === 'rediss:') options.tls = {};
    const db = Number((parsed.pathname || '/0').replace('/', '')) || 0;
    if (db > 0) options.db = db;
    return options;
  }
}
