import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client: Redis | null = null;
  private readonly logger = new Logger(RedisService.name);
  public ready = false;

  constructor(private config: ConfigService) {}

  async onModuleInit() {
    const url = this.config.get<string>('app.redisUrl') ?? 'redis://localhost:6379';
    try {
      this.client = new Redis(url, {
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        lazyConnect: true,
      });
      await this.client.connect().catch(() => null);
      if (this.client.status === 'ready' || this.client.status === 'connect') {
        this.ready = true;
        // Phase 5 harden: never log the URL (may embed a password) — redact credentials.
        const redacted = url.replace(/\/\/([^/@]+)@/, '//***@');
        this.logger.log(`Redis connected: ${redacted}`);
      } else {
        this.logger.warn('Redis unavailable - continuing without cache/queue');
      }
      this.client.on('error', (e) => this.logger.warn(`Redis error: ${e.message}`));
    } catch (e: any) {
      // Phase 5 harden: do not include connection string (may contain password) in warning.
      this.logger.warn('Redis unavailable - continuing without cache/queue');
    }
  }

  async onModuleDestroy() {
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
}
