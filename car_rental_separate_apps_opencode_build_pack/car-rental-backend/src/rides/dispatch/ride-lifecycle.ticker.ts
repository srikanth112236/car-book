import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { RideDispatchService } from './ride-dispatch.service';
import { resolveRideLifecycleTickIntervalMs } from './ride-lifecycle.rules';

/**
 * Local Rides lifecycle ticker (Phase 2.4).
 *
 * Lightweight in-process interval (unref'd, no external job runner dependency)
 * that runs `RideDispatchService.tick()` - expiring lapsed offers, re-waving
 * searching rides, and silently re-matching stalled pre-pickup drivers.
 * Disable via `RIDE_LIFECYCLE_TICKER_ENABLED=false`; tests do not bootstrap
 * the Nest application so no timers leak.
 */
@Injectable()
export class RideLifecycleTickerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(RideLifecycleTickerService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(@Optional() private readonly dispatch?: RideDispatchService) {}

  onApplicationBootstrap(): void {
    const env = process.env;
    const enabledRaw = String(env?.RIDE_LIFECYCLE_TICKER_ENABLED ?? 'true').trim().toLowerCase();
    if (['0', 'false', 'no', 'off'].includes(enabledRaw)) return;
    if (!this.dispatch) return;
    const intervalMs = resolveRideLifecycleTickIntervalMs(env);
    this.timer = setInterval(() => {
      void this.runTick();
    }, intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async runTick(): Promise<void> {
    if (this.running || !this.dispatch) return;
    this.running = true;
    try {
      await this.dispatch.tick({ now: new Date(), env: process.env });
    } catch (error: any) {
      this.logger.warn(`Ride lifecycle tick failed: ${error?.message ?? error}`);
    } finally {
      this.running = false;
    }
  }
}
