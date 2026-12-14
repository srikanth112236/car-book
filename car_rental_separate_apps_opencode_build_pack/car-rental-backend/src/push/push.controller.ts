import { Body, Controller, Delete, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../common/decorators/current-user.decorator';
import { WebPushService } from './web-push.service';

@ApiTags('push')
@ApiBearerAuth()
@Controller('push')
export class PushController {
  constructor(private readonly webPush: WebPushService) {}

  @Get('config')
  config(@CurrentUser() user: AuthUser) {
    return this.webPush.configFor(user);
  }

  @Post('subscriptions')
  subscribe(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
      expirationTime?: number | null;
      userAgent?: string;
    },
  ) {
    return this.webPush.subscribe(user, body);
  }

  @Delete('subscriptions')
  unsubscribe(@CurrentUser() user: AuthUser, @Body() body: { endpoint?: string }) {
    return this.webPush.unsubscribe(user, String(body?.endpoint || ''));
  }

  @Post('test')
  test(@CurrentUser() user: AuthUser) {
    return this.webPush.sendTest(user);
  }
}
