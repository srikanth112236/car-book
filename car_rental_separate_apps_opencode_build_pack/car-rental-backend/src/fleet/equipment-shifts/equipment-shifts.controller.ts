import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequireFeature } from '../../common/decorators/feature.decorator';
import {
  EndEquipmentShiftInput,
  EquipmentShiftsService,
  ShiftLogInput,
  ShiftPingInput,
  StartEquipmentShiftInput,
} from './equipment-shifts.service';

/**
 * Commercial equipment shift proof (Chunk 6.4).
 *
 * POST /api/v1/equipment-shifts/photo               upload hour-meter proof photo
 * POST /api/v1/equipment-shifts                     start shift (hour-meter start photo/reading, operator/attachment, geofence)
 * GET  /api/v1/equipment-shifts                     list shifts for tenant/booking/vehicle
 * GET  /api/v1/equipment-shifts/:id                 shift detail with pings/activity/shift log
 * POST /api/v1/equipment-shifts/:id/pings           record location/activity ping (idle/waiting timers)
 * POST /api/v1/equipment-shifts/:id/log             append operator shift log entry
 * POST /api/v1/equipment-shifts/:id/end             end shift (hour-meter end photo/reading, mismatch check, bundle hash)
 * GET  /api/v1/equipment-shifts/:id/evidence-bundle deterministic dispute evidence bundle
 */
@ApiTags('equipment-shifts')
@ApiBearerAuth()
@RequireFeature('assetClasses10')
@Controller('equipment-shifts')
export class EquipmentShiftsController {
  constructor(private readonly shifts: EquipmentShiftsService) {}

  @RequirePermissions('inspection.manage')
  @Post('photo')
  @UseInterceptors(FileInterceptor('photo', { limits: { fileSize: 8 * 1024 * 1024 } }))
  uploadPhoto(
    @CurrentUser() u: AuthUser,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.shifts.uploadHourMeterPhoto(file, u.companyId);
  }

  @RequirePermissions('inspection.manage')
  @Post()
  start(@CurrentUser() u: AuthUser, @Body() dto: StartEquipmentShiftInput) {
    return this.shifts.startShift(u, dto || ({} as StartEquipmentShiftInput));
  }

  @RequirePermissions('inspection.view')
  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: Record<string, any>) {
    return this.shifts.listShifts(u, q || {});
  }

  @RequirePermissions('inspection.view')
  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.shifts.getShift(u, id);
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/pings')
  ping(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: ShiftPingInput,
  ) {
    return this.shifts.recordPing(u, id, dto || ({} as ShiftPingInput));
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/log')
  log(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: ShiftLogInput,
  ) {
    return this.shifts.appendLog(u, id, dto || ({} as ShiftLogInput));
  }

  @RequirePermissions('inspection.manage')
  @Post(':id/end')
  end(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: EndEquipmentShiftInput,
  ) {
    return this.shifts.endShift(u, id, dto || ({} as EndEquipmentShiftInput));
  }

  @RequirePermissions('inspection.view')
  @Get(':id/evidence-bundle')
  evidenceBundle(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.shifts.getEvidenceBundle(u, id);
  }
}
