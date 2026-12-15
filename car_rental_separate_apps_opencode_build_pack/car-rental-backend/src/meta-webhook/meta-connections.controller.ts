import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';
import { MetaOAuthService } from './meta-oauth.service';

@ApiTags('meta')
@ApiBearerAuth()
@RequireFeature('whatsappSms')
@Controller('meta')
export class MetaConnectionsController {
  constructor(private readonly oauth: MetaOAuthService) {}

  @RequirePermissions('settings.manage')
  @Get('oauth/start')
  oauthStart(@CurrentUser() u: AuthUser) {
    return this.oauth.oauthStart(u);
  }

  /** Browser redirect target from Meta; redirects back into the SPA. */
  @Public()
  @Get('oauth/callback')
  async oauthCallback(@Query() query: Record<string, any>, @Res() res: any) {
    const webUrl = String(process.env.WEB_URL || 'http://localhost:5174').replace(/\/$/, '');
    try {
      const target = await this.oauth.handleCallback(query || {});
      return res.redirect(target);
    } catch (err: any) {
      const message = String(err?.message || 'Meta connection failed').slice(0, 140);
      return res.redirect(`${webUrl}/admin/meta?metaError=${encodeURIComponent(message)}`);
    }
  }

  @RequirePermissions('settings.manage')
  @Get('oauth/session/:sessionId')
  oauthSession(@CurrentUser() u: AuthUser, @Param('sessionId') sessionId: string) {
    return this.oauth.getSession(u, sessionId);
  }

  @RequirePermissions('settings.manage')
  @Get('connections')
  list(@CurrentUser() u: AuthUser) {
    return this.oauth.listConnections(u);
  }

  @RequirePermissions('settings.manage')
  @Post('connections')
  connect(@CurrentUser() u: AuthUser, @Body() body: Record<string, any>) {
    return this.oauth.connect(u, body || {});
  }

  @RequirePermissions('settings.manage')
  @Patch('connections/:id')
  update(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.oauth.updateConnection(u, id, body || {});
  }

  @RequirePermissions('settings.manage')
  @Delete('connections/:id')
  disable(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.oauth.disableConnection(u, id);
  }

  @RequirePermissions('settings.manage')
  @Post('connections/:id/forms/refresh')
  refreshForms(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.oauth.refreshForms(u, id);
  }

  @RequirePermissions('settings.manage')
  @Post('connections/:id/sync')
  sync(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.oauth.syncConnection(u, id);
  }

  @RequirePermissions('settings.manage')
  @Get('lead-events')
  leadEvents(@CurrentUser() u: AuthUser, @Query() q: Record<string, any>) {
    return this.oauth.listLeadEvents(u, q || {});
  }

  @RequirePermissions('settings.manage')
  @Post('lead-events/:id/retry')
  retryEvent(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.oauth.retryEvent(u, id);
  }
}
