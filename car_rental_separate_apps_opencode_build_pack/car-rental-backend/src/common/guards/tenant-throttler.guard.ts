import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHash } from 'crypto';

/**
 * Rate-limit by authenticated session (token fingerprint) instead of IP alone.
 * This prevents one tenant/IP NAT from exhausting another tenant's bucket and
 * makes the default global limit meaningful per session.
 */
@Injectable()
export class TenantThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const auth = req?.headers?.authorization || req?.headers?.Authorization;
    if (typeof auth === 'string' && auth.length > 8) {
      return `tok:${createHash('sha256').update(auth).digest('hex').slice(0, 24)}`;
    }
    const apiKey = req?.headers?.['x-api-key'];
    if (typeof apiKey === 'string' && apiKey) {
      return `key:${createHash('sha256').update(apiKey).digest('hex').slice(0, 24)}`;
    }
    return `ip:${req?.ip || 'unknown'}`;
  }
}
