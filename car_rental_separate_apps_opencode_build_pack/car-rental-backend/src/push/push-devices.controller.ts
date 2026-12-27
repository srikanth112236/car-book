import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Header,
  Injectable,
  Optional,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { Connection } from 'mongoose';
import { Public } from '../common/decorators/auth.decorators';
import {
  assertRiderPrincipalActive,
  resolveJwtAccessSecret,
} from '../common/security/principal-status-check';
import { verifyRideCustomerBearerToken } from '../rides/security/ride-customer-auth';
import {
  PushDevicesService,
  type PushDevicePrincipal,
  type RegisterPushDeviceInput,
  type UpdateLiveActivityInput,
} from './push-devices.service';

/**
 * Guard accepting either a Customer or Captain (rider) bearer token.
 * Rejects staff/admin tokens strictly (403) so auth namespaces stay isolated.
 */
@Injectable()
export class PushDevicePrincipalGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header = req?.headers?.authorization;
    if (typeof header !== 'string' || !/^Bearer\s+/i.test(header)) {
      throw new UnauthorizedException('Bearer token is required');
    }
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) throw new UnauthorizedException('Bearer token is required');

    const secret = resolveJwtAccessSecret(this.config);

    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(token, { secret });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const role = String(payload?.role || payload?.userType || '').trim().toLowerCase();
    const kind = String(payload?.kind || payload?.tokenType || '').trim().toLowerCase();
    const roles = Array.isArray(payload?.roles)
      ? payload.roles.map((entry: any) => String(entry ?? '').trim().toLowerCase())
      : [];

    const isCaptain =
      kind === 'rider' ||
      kind === 'delivery_rider' ||
      role === 'rider' ||
      role === 'delivery_rider' ||
      roles.includes('rider') ||
      roles.includes('delivery_rider');

    if (isCaptain) {
      const riderId = String(payload?.riderId || payload?.deliveryRiderId || '').trim();
      const companyId = String(payload?.companyId || '').trim();
      if (!riderId || !companyId) {
        throw new ForbiddenException('Pilot token is missing riderId or companyId');
      }
      await assertRiderPrincipalActive(this.connection, { companyId, riderId, payload });
      req.pushPrincipal = {
        companyId,
        principalType: 'captain',
        principalId: riderId,
      } satisfies PushDevicePrincipal;
      return true;
    }

    const customer = await verifyRideCustomerBearerToken(
      token,
      this.jwt,
      this.config,
      this.connection,
    );
    req.pushPrincipal = {
      companyId: customer.companyId,
      principalType: 'customer',
      principalId: customer.customerId,
    } satisfies PushDevicePrincipal;
    return true;
  }
}

@ApiTags('push-devices')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller('push/devices')
export class PushDevicesController {
  constructor(private readonly pushDevices: PushDevicesService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  async register(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Body() body: RegisterPushDeviceInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.pushDevices.register(req.pushPrincipal, body);
    res.status(result.created ? 201 : 200);
    return { ok: true, id: result.id, deviceId: result.deviceId };
  }

  @Delete(':deviceId')
  @Header('Cache-Control', 'no-store')
  revoke(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Param('deviceId') deviceId: string,
  ) {
    return this.pushDevices.revokeByDeviceId(req.pushPrincipal, deviceId);
  }

  @Post('unregister')
  @Header('Cache-Control', 'no-store')
  unregister(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Body() body: { pushToken?: string },
  ) {
    return this.pushDevices.unregisterByToken(req.pushPrincipal, String(body?.pushToken ?? ''));
  }

  @Patch('live-activity')
  @Header('Cache-Control', 'no-store')
  updateLiveActivity(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Body() body: UpdateLiveActivityInput,
  ) {
    return this.pushDevices.updateLiveActivity(req.pushPrincipal, body);
  }
}
