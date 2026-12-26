import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { ChangePasswordDto, ForgotPasswordDto, LoginDto, RefreshDto, RegisterDto, ResetPasswordDto, VerifyEmailDto } from './dto/auth.dto';
import { SuperadminService } from '../superadmin/superadmin.service';
import { Public } from '../common/decorators/auth.decorators';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { clearAuthCookies, refreshTokenFromCookie, setAuthCookies } from './auth-cookies';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private auth: AuthService,
    private superadmin: SuperadminService,
  ) {}

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @Post('register')
  async register(@Body() dto: RegisterDto) {
    const result = await this.superadmin.registerTenant(dto);
    return {
      success: true,
      message: (result as any).verificationRequired
        ? 'Account created. Verify your email before signing in.'
        : 'Account created. You can sign in now.',
      verificationRequired: Boolean((result as any).verificationRequired),
      tenant: {
        id: String((result as any).tenant?._id || ''),
        name: (result as any).tenant?.name,
        companyId: (result as any).tenant?.companyId,
      },
      user: (result as any).adminUser,
    };
  }

  @Public()
  @Throttle({ auth: { limit: 20, ttl: 60000 } })
  @Post('verify-email')
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.auth.verifyEmail(dto.token);
  }

  @Public()
  @Throttle({ auth: { limit: 20, ttl: 60000 } })
  @Post('accept-invite')
  @HttpCode(200)
  acceptInvite(@Body() dto: { token: string; newPassword: string }) {
    return this.auth.acceptInvite(dto?.token, dto?.newPassword);
  }

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto & { role?: string; companyId?: string; mfaToken?: string; companySlug?: string },
    @Req() req: any,
    @Res({ passthrough: true }) res: any,
  ) {
    const result: any = await this.auth.login(dto.email, dto.password, dto.role, {
      ip: req.ip,
      ua: req.headers['user-agent'],
    }, dto.companyId, dto.mfaToken, dto.companySlug);
    if (result?.accessToken && result?.refreshToken) {
      setAuthCookies(res, result.accessToken, result.refreshToken);
    }
    return result;
  }

  @ApiBearerAuth()
  @Get('workspaces')
  workspaces(@CurrentUser() u: AuthUser) {
    return this.auth.workspacesFor({ _id: u.sub, companyId: u.companyId, roleIds: u.roleIds, branchIds: u.branchIds, allBranches: u.allBranches, role: u.role, isPlatformSuperAdmin: u.isPlatformSuperAdmin });
  }

  @ApiBearerAuth()
  @Post('switch-workspace')
  @HttpCode(200)
  async switchWorkspace(
    @CurrentUser() u: AuthUser,
    @Body() body: { companyId: string },
    @Res({ passthrough: true }) res: any,
  ) {
    if (!body?.companyId) throw new BadRequestException('companyId is required');
    const result: any = await this.auth.switchWorkspace(u.sub, body.companyId);
    if (result?.accessToken && result?.refreshToken) {
      setAuthCookies(res, result.accessToken, result.refreshToken);
    }
    return result;
  }

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() dto: RefreshDto, @Req() req: any, @Res({ passthrough: true }) res: any) {
    const token = dto?.refreshToken || refreshTokenFromCookie(req);
    if (!token) throw new BadRequestException('Refresh token is required');
    const result: any = await this.auth.refresh(token);
    if (result?.accessToken && result?.refreshToken) {
      setAuthCookies(res, result.accessToken, result.refreshToken);
    }
    return result;
  }

  @ApiBearerAuth()
  @Get('mfa/status')
  mfaStatus(@CurrentUser() u: AuthUser) {
    return this.auth.mfaStatus(u.sub);
  }

  @ApiBearerAuth()
  @Post('mfa/setup')
  mfaSetup(@CurrentUser() u: AuthUser) {
    return this.auth.mfaSetup(u.sub);
  }

  @ApiBearerAuth()
  @Post('mfa/enable')
  @HttpCode(200)
  mfaEnable(@CurrentUser() u: AuthUser, @Body() body: { token: string }) {
    return this.auth.mfaEnable(u.sub, body?.token);
  }

  @ApiBearerAuth()
  @Post('mfa/disable')
  @HttpCode(200)
  mfaDisable(@CurrentUser() u: AuthUser, @Body() body: { password: string }) {
    return this.auth.mfaDisable(u.sub, body?.password);
  }

  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(200)
  async logout(
    @CurrentUser() u: AuthUser,
    @Body() body: { refreshToken?: string; allDevices?: boolean },
    @Req() req: any,
    @Res({ passthrough: true }) res: any,
  ) {
    const result = await this.auth.logout(u.sub, body?.refreshToken || refreshTokenFromCookie(req), body?.allDevices);
    clearAuthCookies(res);
    return result;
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

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('dev/reset-token')
  devResetToken(@Query('email') email?: string) {
    return this.auth.getDevResetToken(email);
  }

  @ApiBearerAuth()
  @Get('me')
  async me(@CurrentUser() u: AuthUser) {
    return this.auth.me(u.sub, u.companyId);
  }
}
