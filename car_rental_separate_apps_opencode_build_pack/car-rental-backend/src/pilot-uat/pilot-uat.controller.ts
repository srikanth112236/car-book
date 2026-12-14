import { Body, Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { PilotUatService } from './pilot-uat.service';
import { CreatePilotUatSignoffDto, RevokePilotUatSignoffDto } from './dto/pilot-uat.dto';

@ApiTags('pilot-uat')
@ApiBearerAuth()
@Controller('pilot/uat')
export class PilotUatController {
  constructor(private readonly pilotUat: PilotUatService) {}

  @Get('status')
  status(@CurrentUser() user: AuthUser, @Query('pilotId') pilotId?: string) {
    return this.pilotUat.status(user, pilotId);
  }

  @Post('signoff')
  sign(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePilotUatSignoffDto,
    @Req() req: Request,
  ) {
    return this.pilotUat.sign(user, dto, {
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('signoff/:id/revoke')
  revoke(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RevokePilotUatSignoffDto,
    @Query('pilotId') pilotId?: string,
  ) {
    return this.pilotUat.revoke(user, pilotId, id, dto.reason);
  }
}
