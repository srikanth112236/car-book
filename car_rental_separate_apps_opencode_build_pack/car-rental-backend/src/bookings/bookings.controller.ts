import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { BookingsService } from './bookings.service';
import { CreateBookingDto, CreatePackageDto, CreateQuoteDto, TransitionBookingDto } from './dto/booking.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions, Public } from '../common/decorators/auth.decorators';

@ApiTags('bookings')
@ApiBearerAuth()
@Controller()
export class BookingsController {
  constructor(private svc: BookingsService) {}

  @RequirePermissions('quotes.create')
  @Post('packages')
  createPkg(@CurrentUser() u: AuthUser, @Body() dto: CreatePackageDto) {
    return this.svc.createPackage(u.companyId, dto);
  }

  @RequirePermissions('quotes.view')
  @Get('packages')
  listPkg(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    return this.svc.listPackages(u.companyId, branchId);
  }

  @RequirePermissions('quotes.view')
  @Get('packages/all')
  listAllPkg(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    return this.svc.listAllPackages(u.companyId, branchId);
  }

  @RequirePermissions('settings.manage')
  @Patch('packages/:id')
  updatePkg(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.svc.updatePackage(u.companyId, id, dto);
  }

  @RequirePermissions('settings.manage')
  @Delete('packages/:id')
  removePkg(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.removePackage(u.companyId, id);
  }

  @RequirePermissions('quotes.create')
  @Post('quotes')
  createQuote(@CurrentUser() u: AuthUser, @Body() dto: CreateQuoteDto) {
    return this.svc.createQuote(u, dto);
  }

  @Public()
  @Get('quotes/public/:id')
  getPublicQuote(@Param('id') id: string) {
    return this.svc.getPublicQuote(id);
  }

  @Public()
  @Post('quotes/public/:id/respond')
  customerRespondQuote(@Param('id') id: string, @Body() b: { action: 'accept' | 'reject'; feedback?: string }) {
    return this.svc.customerRespondQuote(id, b.action, b.feedback);
  }

  @RequirePermissions('quotes.view')
  @Get('quotes')
  listQuotes(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string): Promise<any[]> {
    return this.svc.listQuotes(u.companyId, branchId);
  }

  @RequirePermissions('quotes.view')
  @Get('quotes/:id')
  getQuote(@CurrentUser() u: AuthUser, @Param('id') id: string): Promise<any> {
    return this.svc.getQuote(u.companyId, id);
  }

  @RequirePermissions('quotes.create')
  @Post('quotes/:id/email')
  sendQuoteEmail(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { email?: string }) {
    return this.svc.sendQuoteEmail(u, id, b.email);
  }

  @RequirePermissions('quotes.create')
  @Patch('quotes/:id')
  updateQuote(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { status: string }) {
    return this.svc.updateQuoteStatus(u, id, b.status);
  }

  @RequirePermissions('bookings.create')
  @Post('bookings')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateBookingDto) {
    return this.svc.createBooking(u, dto);
  }

  @RequirePermissions('bookings.view')
  @Get('bookings')
  list(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.svc.listBookings(u, q);
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/:id')
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.getBooking(u, id);
  }

  @RequirePermissions('bookings.edit')
  @Post('bookings/:id/transition')
  transition(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: TransitionBookingDto) {
    return this.svc.transition(u, id, dto.to, dto.reason);
  }

  @RequirePermissions('drivers.assign')
  @Patch('bookings/:id/assign')
  assign(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { vehicleId?: string; driverId?: string; force?: boolean }) {
    return this.svc.assignVehicleDriver(u, id, b.vehicleId, b.driverId, b.force === true);
  }

  @RequirePermissions('bookings.view')
  @Get('availability/dashboard')
  dashboard(@CurrentUser() u: AuthUser, @Query() q: any) {
    const from = q.from ? new Date(q.from) : new Date();
    const to = q.to ? new Date(q.to) : new Date(Date.now() + 7 * 24 * 3600 * 1000);
    return this.svc.getAvailabilityDashboard(u.companyId, from, to, q.branchId);
  }

  @RequirePermissions('bookings.view')
  @Get('availability/check')
  check(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.svc.checkAvailability(
      u.companyId,
      q.vehicleId,
      q.driverId,
      q.scheduledAt ? new Date(q.scheduledAt) : undefined,
      undefined,
      q.estimatedHours ? Number(q.estimatedHours) : undefined,
    );
  }

  @RequirePermissions('bookings.edit')
  @Post('bookings/:id/contract/checklist')
  updateChecklist(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() checklist: any) {
    return this.svc.updateContractChecklist(u, id, checklist);
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/:id/contract')
  getContract(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.getContractDetails(u, id);
  }

  @RequirePermissions('bookings.edit')
  @Post('bookings/:id/contract/sign')
  signContract(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { signatureDataUrl: string }, @Req() req: any) {
    const clientIp = req.ip || req.headers['x-forwarded-for'] || '127.0.0.1';
    return this.svc.signContract(u, id, b.signatureDataUrl, String(clientIp));
  }

  @RequirePermissions('fleet.manage', 'bookings.edit')
  @Post('bookings/qr-verify')
  verifyQrPass(@CurrentUser() u: AuthUser, @Body() b: { qrPassCode: string }) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    if (!b?.qrPassCode) throw new BadRequestException('qrPassCode is required');
    return this.svc.verifyQrPass(u.companyId, b.qrPassCode);
  }
}

