import { Body, Controller, Get, Header, Headers, HttpCode, Post, Query, Req, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/auth.decorators';
import { MetaWebhookService } from './meta-webhook.service';

/**
 * Public Meta webhook endpoint (Meta must reach it without a CRM login).
 * Mounted at root `/webhook` — excluded from the global `/api` prefix in main.ts
 * and version-neutral so Meta's fixed verification URL keeps working.
 */
@ApiTags('meta-webhook')
@Controller({ path: 'webhook', version: VERSION_NEUTRAL })
export class MetaWebhookController {
  constructor(private readonly metaWebhook: MetaWebhookService) {}

  @Public()
  @Get()
  @Header('Content-Type', 'text/plain')
  verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') verifyToken?: string,
    @Query('hub.challenge') challenge?: string,
  ): string {
    return this.metaWebhook.verifySubscription(mode, verifyToken, challenge);
  }

  @Public()
  @Post()
  @HttpCode(200)
  receive(
    @Body() payload: any,
    @Req() req: any,
    @Headers('x-hub-signature-256') signature256?: string,
    @Headers('x-hub-signature') signature?: string,
  ) {
    return this.metaWebhook.handleEvent(payload, {
      rawBody: req?.rawBody as Buffer | undefined,
      signature: signature256 ?? signature,
    });
  }
}
