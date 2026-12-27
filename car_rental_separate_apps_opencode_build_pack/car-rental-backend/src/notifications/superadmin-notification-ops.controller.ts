import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';
import {
  computeFatigueScore,
  isPromoPushKilled,
} from './budget-fatigue-guard.rules';
import { isInsideQuietHours } from './smart-engagement.rules';
import { NotificationsService } from './notifications.service';
import {
  RetentionEngineService,
  RetentionSimulateInput,
} from './retention-engine.service';

export interface CampaignRecipientCandidate {
  userId: string;
  optedOut?: boolean;
  appNotificationsMuted?: boolean;
  promoChannelMuted?: boolean;
  ignoredLast7Days?: number;
  dismissedLast7Days?: number;
  localMinutesOfDay?: number;
}

export class SuperadminCampaignBlastDto {
  @IsOptional()
  @IsIn(['customer', 'captain'])
  audience?: 'customer' | 'captain';

  @IsString()
  title: string;

  @IsString()
  body: string;

  @IsOptional()
  @IsString()
  deepLink?: string;

  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @IsOptional()
  @IsArray()
  recipients?: CampaignRecipientCandidate[];

  @IsOptional()
  @IsNumber()
  sampleLimit?: number;
}

export interface CampaignBlastEvaluation {
  dryRun: boolean;
  killSwitchActive: boolean;
  matchedCount: number;
  excludedCount: number;
  sentCount: number;
  sample: Array<{ userId: string; title: string; body: string; deepLink?: string }>;
}

export function evaluateSuperadminCampaignBlast(
  dto: SuperadminCampaignBlastDto,
  env: NodeJS.ProcessEnv = process.env,
): CampaignBlastEvaluation {
  const dryRun = dto?.dryRun !== false;
  const killSwitchActive = isPromoPushKilled(env);
  const audience = dto?.audience === 'captain' ? 'captain' : 'customer';

  if (dto?.deepLink) {
    const link = String(dto.deepLink).trim();
    if (!link.startsWith('kwiqdo://') && !link.startsWith('kwiqdo-captain://')) {
      throw new BadRequestException(
        'deepLink must start with kwiqdo:// or kwiqdo-captain://',
      );
    }
  }

  if (!dryRun && killSwitchActive) {
    throw new ServiceUnavailableException(
      'Promo push kill switch is active (PROMO_PUSH_ENABLED=false).',
    );
  }

  const quietStart = audience === 'captain' ? '22:30' : '22:00';
  const quietEnd = audience === 'captain' ? '06:30' : '08:00';
  const recipients = Array.isArray(dto?.recipients) ? dto.recipients : [];
  const matched: CampaignRecipientCandidate[] = [];
  let excludedCount = 0;

  for (const r of recipients) {
    const muted = Boolean(
      r?.optedOut || r?.appNotificationsMuted || r?.promoChannelMuted,
    );
    const fatigue = computeFatigueScore({
      ignoredLast7Days: Number(r?.ignoredLast7Days ?? 0),
      dismissedLast7Days: Number(r?.dismissedLast7Days ?? 0),
      appNotificationsMuted: Boolean(r?.appNotificationsMuted),
      promoChannelMuted: Boolean(r?.promoChannelMuted),
    });
    const inQuiet =
      typeof r?.localMinutesOfDay === 'number' &&
      isInsideQuietHours(r.localMinutesOfDay, quietStart, quietEnd);
    if (muted || inQuiet || fatigue >= 70) {
      excludedCount += 1;
      continue;
    }
    matched.push(r);
  }

  const sampleLimit = Math.max(1, Math.min(20, Number(dto?.sampleLimit ?? 5)));
  const sample = matched.slice(0, sampleLimit).map((r) => ({
    userId: String(r.userId),
    title: String(dto.title || ''),
    body: String(dto.body || ''),
    ...(dto.deepLink ? { deepLink: String(dto.deepLink).trim() } : {}),
  }));

  return {
    dryRun,
    killSwitchActive,
    matchedCount: matched.length,
    excludedCount,
    sentCount: 0,
    sample,
  };
}

/**
 * Platform-wide read-only notification operations analytics plus safe
 * platform retry/prune controls. Tenant-scoped/scoped-list access lives in
 * NotificationsController (/notifications/ops/*).
 */
@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('superadmin/notifications')
export class SuperadminNotificationOpsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly retention: RetentionEngineService,
  ) {}

  @Post('campaigns/blast')
  campaignBlast(@Body() body: SuperadminCampaignBlastDto) {
    return evaluateSuperadminCampaignBlast(body);
  }

  @Get('analytics')
  analytics(@Query() q: Record<string, any>) {
    return this.notifications.platformOpsAnalytics(q || {});
  }

  @Get('deliveries')
  deliveries(@Query() q: Record<string, any>) {
    return this.notifications.superadminDeliveries(q || {});
  }

  @Post('prune')
  prune(@Body() body: { days?: number }) {
    return this.notifications
      .pruneOldNotifications(body?.days)
      .then((result) => ({ success: true, ...result }));
  }

  @Post(':id/retry')
  async retry(@Param('id') id: string) {
    const row: any = await this.notifications.findDeliveryForPlatform(id);
    if (!row) throw new BadRequestException('Notification not found');
    const retried = await this.notifications.retry(
      String(row._id),
      String(row.companyId),
    );
    if (!retried) throw new BadRequestException('Notification not found');
    return retried;
  }

  @Get('retention/overview')
  retentionOverview() {
    return this.retention.getOverview();
  }

  @Get('retention/config')
  retentionConfig() {
    return this.retention.getConfig().then((config) => ({ success: true, config }));
  }

  @Post('retention/config')
  updateRetentionConfig(@Body() body: Record<string, any>) {
    return this.retention.updateConfig(body || {});
  }

  @Post('retention/run')
  runRetentionNow(@Body() body: { dryRun?: boolean; companyId?: string; limit?: number }) {
    return this.retention.runNow(body || {});
  }

  @Get('retention/logs')
  retentionLogs(@Query() q: Record<string, any>) {
    return this.retention.listLogs(q || {});
  }

  @Post('retention/simulate')
  simulateRetention(@Body() body: RetentionSimulateInput) {
    return this.retention.simulate(body);
  }
}
