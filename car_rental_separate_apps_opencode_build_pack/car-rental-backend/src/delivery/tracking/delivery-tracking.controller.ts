import {
  Controller,
  Get,
  Optional,
  Param,
  Query,
  Req,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import type { DeliveryTrackPollResponseDto } from '../contracts/delivery.dto';
import { DeliveryRealtimeBufferService } from '../realtime/delivery-realtime-buffer.service';
import { DeliveryRealtimePubSubService } from '../realtime/delivery-realtime-pubsub.service';
import {
  DELIVERY_REALTIME_CHANNEL,
  jobRoom,
  parseDeliveryRealtimeCursor,
  resolveDeliveryRealtimeTiming,
  type DeliveryRealtimeEnvelope,
} from '../realtime/delivery-realtime.types';
import { DeliveryTrackingService } from './delivery-tracking.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';

/**
 * Public delivery tracking + realtime fallback APIs (Chunk 4.2).
 *
 * - GET /public/marketplace/delivery/track/{token}         status/timeline
 * - GET /public/marketplace/delivery/track/{token}/events  buffer resume poll
 * - GET /public/marketplace/delivery/track/{token}/stream  SSE stream with replay
 *
 * All three are authorized by the same job-scoped expiring tracking token and
 * enforce the stored token hash/revocation check.
 */
@ApiTags('delivery-public')
@Controller('public/marketplace/delivery')
@UseInterceptors(DeliveryContractHeadersInterceptor)
export class DeliveryTrackingController {
  constructor(
    private readonly tracking: DeliveryTrackingService,
    private readonly buffer: DeliveryRealtimeBufferService,
    private readonly pubsub: DeliveryRealtimePubSubService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @Get('track/:token')
  async getTracking(@Param('token') token: string) {
    return this.tracking.getTracking(token);
  }

  @Public()
  @Throttle({ default: { limit: 240, ttl: 60000 } })
  @Get('track/:token/events')
  async poll(
    @Param('token') token: string,
    @Query('lastSeq') lastSeq?: string,
  ): Promise<DeliveryTrackPollResponseDto> {
    const { job } = await this.tracking.authorize(token);
    this.deliveryMetrics?.inc('delivery_ws_fallbacks_total', { transport: 'poll' });
    const cursor = parseDeliveryRealtimeCursor(lastSeq);
    const replay = await this.buffer.resume('job', job.jobId, cursor);
    const timing = resolveDeliveryRealtimeTiming(process.env);
    return {
      jobId: String(job.jobId),
      room: jobRoom(job.jobId),
      stream: { type: 'job', id: String(job.jobId) },
      fromSeq: cursor,
      latestSeq: replay.latestSeq,
      ...(replay.earliestSeq !== null ? { earliestSeq: replay.earliestSeq } : {}),
      truncated: replay.truncated,
      events: replay.events,
      heartbeatIntervalMs: timing.heartbeatIntervalMs,
      serverTime: new Date().toISOString(),
    } as DeliveryTrackPollResponseDto;
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('track/:token/stream')
  async stream(
    @Param('token') token: string,
    @Query('lastSeq') lastSeq: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const { job } = await this.tracking.authorize(token);
    this.deliveryMetrics?.inc('delivery_ws_fallbacks_total', { transport: 'sse' });
    const cursor = parseDeliveryRealtimeCursor(lastSeq);
    const jobId = String(job.jobId);
    const room = jobRoom(jobId);
    const timing = resolveDeliveryRealtimeTiming(process.env);
    const replay = await this.buffer.resume('job', jobId, cursor);

    let closed = false;
    let lastSentSeq = cursor;
    let replaying = true;
    const pending: DeliveryRealtimeEnvelope[] = [];
    let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
    let unsubscribe: (() => Promise<void>) | undefined;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = undefined;
      }
      const off = unsubscribe;
      unsubscribe = undefined;
      if (off) {
        void Promise.resolve(off()).catch(() => undefined);
      }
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

    const writeEnvelope = (envelope: DeliveryRealtimeEnvelope): void => {
      if (!envelope || Number(envelope.seq) <= lastSentSeq) return;
      lastSentSeq = Number(envelope.seq);
      write(`data: ${JSON.stringify(envelope)}\n\n`);
    };

    const handler = (message: any) => {
      if (closed || !message || typeof message !== 'object') return;
      if (message.room !== room) return;
      const envelope = message.envelope as DeliveryRealtimeEnvelope | undefined;
      if (!envelope || envelope.room !== room || envelope.type !== message.event) return;
      if (replaying) {
        pending.push(envelope);
        return;
      }
      writeEnvelope(envelope);
    };

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    res.on?.('close', cleanup);
    req.on?.('aborted', cleanup);
    unsubscribe = await this.pubsub.subscribe(DELIVERY_REALTIME_CHANNEL, handler);
    if (closed) {
      await unsubscribe().catch(() => undefined);
      return;
    }

    // Merge replayed + concurrently-arrived live envelopes in seq order once.
    const ordered = [...replay.events, ...pending].sort((a, b) => Number(a.seq) - Number(b.seq));
    write(
      `event: realtime:ready\ndata: ${JSON.stringify({
        jobId,
        room,
        stream: { type: 'job', id: jobId },
        fromSeq: cursor,
        latestSeq: Math.max(replay.latestSeq, lastSentSeq),
        hasGap: replay.truncated,
        truncated: replay.truncated,
        heartbeatIntervalMs: timing.heartbeatIntervalMs,
        serverTime: new Date().toISOString(),
      })}\n\n`,
    );
    for (const envelope of ordered) writeEnvelope(envelope);
    replaying = false;
    // Drain any envelopes queued while replay was being written.
    for (const envelope of pending.sort((a, b) => Number(a.seq) - Number(b.seq))) {
      writeEnvelope(envelope);
    }
    pending.length = 0;

    const heartbeatMs = Math.max(1_000, Number(timing.heartbeatIntervalMs) || 15_000);
    heartbeatTimer = setInterval(() => {
      write(`: heartbeat ${new Date().toISOString()}\n\n`);
    }, heartbeatMs);
    (heartbeatTimer as any).unref?.();
    if (closed && heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = undefined;
    }
  }
}
