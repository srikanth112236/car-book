import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Cloudflare Turnstile server-side verification (canonical siteverify).
 *
 * Disabled (no-op) unless TURNSTILE_SECRET is configured, so local/dev and the
 * e2e suite keep working without a widget. When enabled it fails closed:
 * the token must exist, siteverify must succeed, the action must match and the
 * frontend hostname must be in TURNSTILE_HOSTNAMES.
 */
@Injectable()
export class TurnstileService {
  private readonly logger = new Logger(TurnstileService.name);

  constructor(private readonly config: ConfigService) {}

  private secret(): string {
    return String(this.config.get<string>('TURNSTILE_SECRET') ?? process.env.TURNSTILE_SECRET ?? '').trim();
  }

  private expectedHostnames(): Set<string> {
    const raw = String(this.config.get<string>('TURNSTILE_HOSTNAMES') ?? process.env.TURNSTILE_HOSTNAMES ?? '');
    return new Set(raw.split(',').map((h) => h.trim()).filter(Boolean));
  }

  isEnabled(): boolean {
    return this.secret().length > 0;
  }

  async verify(token: unknown, action: string, remoteIp?: string): Promise<void> {
    const secret = this.secret();
    if (!secret) return; // not configured: no-op (local/dev, e2e)
    const expectedHostnames = this.expectedHostnames();
    if (
      typeof token !== 'string' ||
      token.length === 0 ||
      token.length > 2048 ||
      expectedHostnames.size === 0
    ) {
      throw new ForbiddenException('Human verification is required');
    }
    let result: any;
    try {
      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(10_000),
        body: new URLSearchParams({
          secret,
          response: token,
          ...(remoteIp ? { remoteip: remoteIp } : {}),
        }),
      });
      if (!response.ok) throw new Error(`siteverify ${response.status}`);
      result = await response.json();
    } catch (err: any) {
      this.logger.warn(`Turnstile siteverify unavailable: ${err?.message}`);
      throw new ForbiddenException('Human verification is unavailable, try again');
    }
    if (!result?.success || result.action !== action || !expectedHostnames.has(String(result.hostname))) {
      throw new ForbiddenException('Human verification failed');
    }
  }
}
