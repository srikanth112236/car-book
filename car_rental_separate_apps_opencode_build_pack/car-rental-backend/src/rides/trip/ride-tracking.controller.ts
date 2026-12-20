import {
  Controller,
  Get,
  Optional,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideTrackingService } from './ride-tracking.service';

export function parseRideTrackingCursor(raw: unknown): number {
  const parsed = Number.parseInt(String(raw ?? 0), 10);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

export function resolveRideTrackingStreamTiming(env: NodeJS.ProcessEnv = process.env): {
  pollIntervalMs: number;
  heartbeatIntervalMs: number;
} {
  const pollRaw = Number(env?.RIDE_TRACKING_POLL_MS);
  const heartbeatRaw = Number(env?.RIDE_TRACKING_HEARTBEAT_MS);
  const pollIntervalMs = Number.isFinite(pollRaw) ? Math.min(10000, Math.max(250, Math.trunc(pollRaw))) : 1000;
  const heartbeatIntervalMs = Number.isFinite(heartbeatRaw)
    ? Math.min(60000, Math.max(5000, Math.trunc(heartbeatRaw)))
    : 15000;
  return { pollIntervalMs, heartbeatIntervalMs };
}

/**
 * Public ride tracking APIs (Phase 2.5):
 *  - GET /api/v1/public/rides/track/:token          safe tracking read model
 *  - GET /api/v1/public/rides/track/:token/events   buffered events after lastSeq
 *  - GET /api/v1/public/rides/track/:token/stream   SSE stream with replay + heartbeat
 * All authorized solely by the ride-scoped expiring signed share token.
 */
@ApiTags('rides-public')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Controller('public/rides')
export class RideTrackingController {
  constructor(private readonly tracking: RideTrackingService) {}

  @Public()
  @Throttle({ auth: { limit: 240, ttl: 60000 } })
  @Get('track/:token')
  getTracking(@Param('token') token: string) {
    return this.tracking.getTracking(token);
  }

  @Public()
  @Throttle({ auth: { limit: 240, ttl: 60000 } })
  @Get('track/:token/events')
  pollEvents(@Param('token') token: string, @Query('lastSeq') lastSeq?: string) {
    return this.tracking.pollEvents(token, parseRideTrackingCursor(lastSeq));
  }

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Get('track/:token/stream')
  async stream(
    @Param('token') token: string,
    @Query('lastSeq') lastSeq: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const summary = await this.tracking.authorizeRideSummary(token, { env: process.env });
    const cursor = parseRideTrackingCursor(lastSeq);
    const timing = resolveRideTrackingStreamTiming(process.env);
    let closed = false;
    let lastSentSeq = cursor;
    let polling = false;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (pollTimer) clearInterval(pollTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      pollTimer = undefined;
      heartbeatTimer = undefined;
      try {
        if (!res.writableEnded) res.end();
      } catch {
        /* ignore */
      }
    };
    const write = (chunk: string): boolean => {
      if (closed) return false;
      try {
        res.write(chunk);
        return true;
      } catch {
        cleanup();
        return false;
      }
    };
    const writeEnvelope = (envelope: any) => {
      if (!envelope || Number(envelope.seq) <= lastSentSeq) return;
      lastSentSeq = Number(envelope.seq);
      write(`data: ${JSON.stringify(envelope)}\n\n`);
    };

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.on?.('close', cleanup);
    req.on?.('aborted', cleanup);

    const ready = {
      rideId: summary.rideId,
      stream: { type: 'ride', id: summary.rideId },
      fromSeq: cursor,
      heartbeatIntervalMs: timing.heartbeatIntervalMs,
      serverTime: new Date().toISOString(),
    };
    write(`event: realtime:ready\ndata: ${JSON.stringify(ready)}\n\n`);

    const drain = async (): Promise<void> => {
      if (polling || closed) return;
      polling = true;
      try {
        for (let guard = 0; guard < 10 && !closed; guard += 1) {
          const result: any = await this.tracking.pollEvents(token, lastSentSeq, { env: process.env, limit: 500 });
          for (const envelope of result.events ?? []) writeEnvelope(envelope);
          if (!result.hasMore) break;
        }
      } catch (error: any) {
        if (error?.response?.code === 'RIDE_TRACKING_TOKEN_EXPIRED' || error?.getResponse?.()?.code === 'RIDE_TRACKING_TOKEN_EXPIRED') {
          cleanup();
        }
      } finally {
        polling = false;
      }
    };

    await drain();
    if (closed) return;
    pollTimer = setInterval(() => void drain(), timing.pollIntervalMs);
    (pollTimer as any).unref?.();
    heartbeatTimer = setInterval(() => {
      write(`: heartbeat ${new Date().toISOString()}\n\n`);
    }, timing.heartbeatIntervalMs);
    (heartbeatTimer as any).unref?.();
  }
}
