import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { ChangePasswordDto, ForgotPasswordDto, LoginDto, RefreshDto, ResetPasswordDto } from './dto/auth.dto';
import { Public } from '../common/decorators/auth.decorators';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Post('login')
  @HttpCode(200)
  login(@Body() dto: LoginDto & { role?: string }, @Req() req: any) {
    return this.auth.login(dto.email, dto.password, dto.role, {
      ip: req.ip,
      ua: req.headers['user-agent'],
    });
  }

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(200)
  logout(@CurrentUser() u: AuthUser, @Body() body: { refreshToken?: string; allDevices?: boolean }) {
    return this.auth.logout(u.sub, body?.refreshToken, body?.allDevices);
  }

  @ApiBearerAuth()
  @Post('change-password')
  changePassword(@CurrentUser() u: AuthUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(u.sub, dto.currentPassword, dto.newPassword);
  }

  @ApiBearerAuth()
  @Post('force-change-password')
  @HttpCode(200)
  forceChangePassword(@CurrentUser() u: AuthUser, @Body() body: { newPassword: string }) {
    return this.auth.forceChangePassword(u.sub, body?.newPassword);
  }

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Post('forgot-password')
  @HttpCode(200)
  forgot(@Body() dto: ForgotPasswordDto) {
    return this.auth.forgot(dto.email);
  }

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Post('reset-password')
  @HttpCode(200)
  reset(@Body() dto: ResetPasswordDto) {
    return this.auth.reset(dto.token, dto.newPassword);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return this.auth.me(u.sub);
  }
}
