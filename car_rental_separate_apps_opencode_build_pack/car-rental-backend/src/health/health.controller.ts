import { BadRequestException, Controller, Get, Optional, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { Request, Response } from 'express';
import { Public } from '../common/decorators/auth.decorators';
import { MetricsService } from '../common/metrics/metrics.service';
import { RealtimeMetricsService } from '../common/metrics/realtime-metrics.service';
import { DeliveryMetricsService } from '../delivery/observability/delivery-metrics.service';
import { RidesMetricsService } from '../rides/observability/rides-metrics.service';
import { NotificationObservabilityService } from '../push/notification-observability.service';
import { ProductionReadinessService } from './production-readiness.service';
import { QueueService } from '../common/queue/queue.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private conn: Connection,
    private readiness: ProductionReadinessService,
    private metrics: MetricsService,
    private queue: QueueService,
    private realtimeMetrics: RealtimeMetricsService,
    @Optional() private deliveryMetrics?: DeliveryMetricsService,
    @Optional() private ridesMetrics?: RidesMetricsService,
    @Optional() private notificationOps?: NotificationObservabilityService,
  ) {}

  @Public()
  @Get()
  live() {
    return { success: true, status: 'ok', timestamp: new Date().toISOString() };
  }

  @Public()
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const result = await this.readiness.evaluate();
    res.status(result.ready ? 200 : 503);
    return result;
  }

  @Public()
  @Get('metrics')
  async metricsText(@Req() req: Request, @Res() res: Response) {
    const requiredToken = String(process.env.METRICS_TOKEN || '').trim();
    if (requiredToken && String(req.headers['x-metrics-token'] || '') !== requiredToken) {
      return res.status(401).json({ message: 'Invalid metrics token' });
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const globalText = await this.metrics.render();
    const deliveryText = this.deliveryMetrics?.renderPrometheus();
    const ridesText = this.ridesMetrics?.renderPrometheus();
    const notificationText = this.notificationOps
      ? await this.notificationOps.renderPrometheus().catch(() => '')
      : '';
    return res.send(
      [globalText, deliveryText, ridesText, notificationText].filter(Boolean).join('\n'),
    );
  }

  @Public()
  @Get('slo')
  async slo(@Req() req: Request, @Res() res: Response) {
    const requiredToken = String(process.env.METRICS_TOKEN || '').trim();
    if (requiredToken && String(req.headers['x-metrics-token'] || '') !== requiredToken) {
      return res.status(401).json({ message: 'Invalid metrics token' });
    }
    const snapshot = await this.metrics.snapshot();
    res.setHeader('Cache-Control', 'no-store');
    const [readiness, notifications] = await Promise.all([
      this.readiness.evaluate(),
      this.notificationOps ? this.notificationOps.getHealth().catch(() => null) : null,
    ]);
    return res.json({
      ...snapshot,
      ready: readiness.ready,
      realtime: this.realtimeMetrics.snapshot(),
      ...(this.deliveryMetrics ? { delivery: this.deliveryMetrics.snapshot() } : {}),
      ...(this.ridesMetrics ? { rides: this.ridesMetrics.snapshot() } : {}),
      ...(notifications ? { notifications } : {}),
    });
  }

  @Public()
  @Get('realtime')
  realtime(@Req() req: Request, @Res() res: Response) {
    const requiredToken = String(process.env.METRICS_TOKEN || '').trim();
    if (requiredToken && String(req.headers['x-metrics-token'] || '') !== requiredToken) {
      return res.status(401).json({ message: 'Invalid metrics token' });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json(this.realtimeMetrics.snapshot());
  }

  @Public()
  @Get('release')
  async release(@Req() req: Request, @Res() res: Response) {
    const requiredToken = String(process.env.METRICS_TOKEN || '').trim();
    if (requiredToken && String(req.headers['x-metrics-token'] || '') !== requiredToken) {
      return res.status(401).json({ message: 'Invalid metrics token' });
    }
    const [readiness, slo] = await Promise.all([this.readiness.evaluate(), this.metrics.snapshot()]);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      version: process.env.APP_VERSION || '1.0.0',
      commit: process.env.GIT_COMMIT || 'unknown',
      environment: process.env.NODE_ENV || 'development',
      ready: readiness.ready,
      failedRequired: readiness.failedRequired,
      warnings: readiness.warnings,
      slo,
      timestamp: new Date().toISOString(),
    });
  }

  @Public()
  @Get('queue')
  async queueStatus(@Req() req: Request, @Res() res: Response) {
    const requiredToken = String(process.env.METRICS_TOKEN || '').trim();
    if (requiredToken && String(req.headers['x-metrics-token'] || '') !== requiredToken) {
      return res.status(401).json({ message: 'Invalid metrics token' });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json(await this.queue.status());
  }
}
