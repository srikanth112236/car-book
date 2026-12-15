import { Body, Controller, Delete, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { PlatformMessagingService } from '../messaging/platform-messaging.service';
import { WebPushService } from './web-push.service';

@ApiTags('push')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('superadmin/push')
export class SuperadminPushController {
  constructor(
    private readonly platform: PlatformMessagingService,
    private readonly webPush: WebPushService,
  ) {}

  @Get('vapid')
  status() {
    return this.platform.status();
  }

  @Post('vapid')
  async generate(@CurrentUser() user: AuthUser, @Body() body: { subject?: string }) {
    const status = await this.platform.generateKeys(user.email, body?.subject);
    await this.webPush.reload();
    return status;
  }

  @Delete('vapid')
  async disable(@CurrentUser() user: AuthUser) {
    const status = await this.platform.disable(user.email);
    await this.webPush.reload();
    return status;
  }
}
