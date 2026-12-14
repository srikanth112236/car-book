import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { OpsCommandService } from './ops-command.service';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('operations')
@ApiBearerAuth()
@RequireFeature('dispatchDriverDuty')
@Controller('ops')
export class OpsController {
  constructor(private readonly ops: OpsCommandService) {}

  @RequirePermissions('bookings.view')
  @Get('command-center')
  commandCenter(@CurrentUser() user: AuthUser) {
    return this.ops.commandCenter(user);
  }

  @RequirePermissions('bookings.view')
  @Get('digest')
  async digest(@CurrentUser() user: AuthUser) {
    const snapshot = await this.ops.commandCenter(user);
    return { generatedAt: snapshot.generatedAt, digest: snapshot.digest, counts: snapshot.counts };
  }
}
