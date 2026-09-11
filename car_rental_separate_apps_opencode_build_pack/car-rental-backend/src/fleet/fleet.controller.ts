import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FleetService } from './fleet.service';
import { CreateDriverDto, CreateRideDto, CreateVehicleDto, RideActionDto } from './dto/fleet.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('fleet')
@ApiBearerAuth()
@Controller()
export class FleetController {
  constructor(private fleet: FleetService) {}

  @RequirePermissions('vehicles.manage')
  @Post('vehicles')
  createVehicle(@CurrentUser() u: AuthUser, @Body() dto: CreateVehicleDto) {
    return this.fleet.createVehicle(u, dto);
  }

  @RequirePermissions('vehicles.view')
  @Get('vehicles')
  listVehicles(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.fleet.listVehicles(u, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('vehicles/:id/schedule')
  vehicleSchedule(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Query('at') at?: string,
  ) {
    return this.fleet.vehicleSchedule(u, id, at ? new Date(at) : undefined);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('vehicles/:id/status')
  vehicleStatus(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { status: string }) {
    return this.fleet.setVehicleStatus(u, id, b.status);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicles/:id/maintenance')
  maintenance(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: any) {
    return this.fleet.addMaintenance(u, id, b);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicles/:id/documents')
  document(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: any) {
    return this.fleet.addDocument(u, id, b);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicles/:id/delete')
  deleteVehicle(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.deleteVehicle(u, id);
  }

  @RequirePermissions('drivers.manage')
  @Post('drivers')
  createDriver(@CurrentUser() u: AuthUser, @Body() dto: CreateDriverDto) {
    return this.fleet.createDriver(u, dto);
  }

  @RequirePermissions('drivers.view')
  @Get('drivers')
  listDrivers(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.fleet.listDrivers(u, q);
  }

  @RequirePermissions('drivers.assign')
  @Get('drivers/eligible')
  eligible(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    return this.fleet.eligibleDrivers(u.companyId, branchId);
  }

  @Get('drivers/me')
  getDriverMe(@CurrentUser() u: AuthUser) {
    return this.fleet.getDriverMe(u);
  }

  @Patch('drivers/me')
  updateDriverMe(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.fleet.updateDriverMe(u, dto);
  }

  @RequirePermissions('drivers.view')
  @Get('drivers/:id')
  getDriver(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.getDriver(u, id);
  }

  @RequirePermissions('drivers.manage')
  @Patch('drivers/:id')
  updateDriver(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.fleet.updateDriver(u, id, dto);
  }

  @RequirePermissions('drivers.manage')
  @Patch('drivers/:id/status')
  driverStatus(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { status: string }) {
    return this.fleet.setDriverStatus(u, id, b.status);
  }

  @RequirePermissions('drivers.manage')
  @Post('drivers/:id/delete')
  deleteDriver(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.deleteDriver(u, id);
  }

  @RequirePermissions('rides.manage')
  @Post('rides')
  createRide(@CurrentUser() u: AuthUser, @Body() dto: CreateRideDto) {
    return this.fleet.createRide(u, dto);
  }

  @RequirePermissions('rides.manage')
  @Get('rides/by-booking/:bookingId')
  getRideByBooking(@CurrentUser() u: AuthUser, @Param('bookingId') bookingId: string) {
    return this.fleet.getRideByBooking(u, bookingId);
  }

  @RequirePermissions('rides.manage')
  @Post('rides/:id/action')
  rideAction(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: RideActionDto) {
    return this.fleet.rideAction(u, id, dto);
  }

  @RequirePermissions('bookings.view')
  @Get('dispatch/board')
  board(@CurrentUser() u: AuthUser) {
    return this.fleet.dispatchBoard(u);
  }
}
