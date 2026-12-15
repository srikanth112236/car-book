import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/auth.decorators';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { MessagingSettingsService } from './messaging-settings.service';
import { MessagingReceiptsService } from './messaging-receipts.service';

@ApiTags('messaging')
@ApiBearerAuth()
@Controller('messaging')
export class MessagingController {
  constructor(
    private readonly settings: MessagingSettingsService,
    private readonly receipts: MessagingReceiptsService,
  ) {}

  @RequirePermissions('settings.manage')
  @Get('settings')
  getSettings(@CurrentUser() u: AuthUser) {
    return this.settings.getSettings(u.companyId);
  }

  @RequirePermissions('settings.manage')
  @Post('settings/:channel')
  updateChannel(
    @CurrentUser() u: AuthUser,
    @Param('channel') channel: string,
    @Body() body: Record<string, any>,
  ) {
    return this.settings.updateChannel(u.companyId, u.email, channel, body || {});
  }

  @RequirePermissions('settings.manage')
  @Post('settings/:channel/verify')
  verify(@CurrentUser() u: AuthUser, @Param('channel') channel: string) {
    return this.settings.verifySender(u.companyId, u.email, channel);
  }

  @RequirePermissions('settings.manage')
  @Throttle({ default: { limit: 6, ttl: 60000 } })
  @Post('settings/:channel/test')
  test(
    @CurrentUser() u: AuthUser,
    @Param('channel') channel: string,
    @Body() body: { to?: string },
  ) {
    return this.settings.testSend(u.companyId, u.email, channel, String(body?.to || ''));
  }

  @RequirePermissions('settings.manage')
  @Throttle({ default: { limit: 4, ttl: 60000 } })
  @Post('receipt-secret/rotate')
  rotateReceiptSecret(@CurrentUser() u: AuthUser) {
    return this.settings.rotateReceiptSecret(u.companyId, u.email);
  }
}

/**
 * Provider receipt callbacks. Authentication is per-tenant and happens before
 * any payload processing: a constant-time secret header/query check, or an
 * HMAC-SHA256 signature over the raw body with the tenant receipt secret.
 */
@ApiTags('messaging')
@Public()
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('messaging/receipts')
export class MessagingReceiptsController {
  constructor(
    private readonly settings: MessagingSettingsService,
    private readonly receipts: MessagingReceiptsService,
  ) {}

  /** Meta WhatsApp webhook subscription challenge. */
  @Get(':companyId')
  verifyWebhook(
    @Param('companyId') companyId: string,
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    if (String(mode) !== 'subscribe') return { ok: false };
    return this.settings.resolveWhatsappVerifyToken(companyId).then((expected) => {
      if (expected && token && String(token) === expected) return String(challenge || '');
      return { ok: false };
    });
  }

  @Post(':companyId')
  @HttpCode(202)
  async receive(
    @Param('companyId') companyId: string,
    @Body() body: any,
    @Headers() headers: Record<string, string>,
    @Query() query: Record<string, string>,
    @Req() req: any,
  ) {
    const channel = String(query.channel || body?.channel || 'unknown');
    const provided = String(
      headers['x-wheelhouse-receipt-secret'] || query.secret || '',
    ).trim();
    let authorized = provided
      ? await this.settings.verifyReceiptSecret(companyId, provided)
      : false;
    const signature = String(headers['x-wheelhouse-signature'] || '').trim();
    if (!authorized && signature) {
      const raw = req?.rawBody ? Buffer.from(req.rawBody) : Buffer.from(JSON.stringify(body || {}));
      authorized = await this.settings.verifyReceiptSignature(companyId, raw, signature);
    }
    if (!authorized) {
      // Do not reveal whether the tenant or secret was wrong.
      return { received: 0 };
    }
    const parsed = this.receipts.parse(channel, body);
    const updated = await this.receipts.apply(companyId, channel, parsed);
    if (parsed.length) {
      await this.settings.markReceipt(companyId, channel, parsed[parsed.length - 1].status);
    }
    return { received: parsed.length, updated };
  }
}
