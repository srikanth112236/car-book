import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { BookingsService } from './bookings.service';
import { WaitlistService } from './waitlist.service';
import { RecurringBookingService } from './recurring-booking.service';
import { CreateBookingDto, CreatePackageDto, CreateQuoteDto, TransitionBookingDto } from './dto/booking.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions, Public } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('bookings')
@ApiBearerAuth()
@RequireFeature('crmBookings')
@Controller()
export class BookingsController {
  constructor(
    private svc: BookingsService,
    private waitlist: WaitlistService,
    private recurring: RecurringBookingService,
  ) {}

  @RequirePermissions('quotes.create')
  @Post('packages')
  createPkg(@CurrentUser() u: AuthUser, @Body() dto: CreatePackageDto) {
    return this.svc.createPackage(u, dto);
  }

  @RequirePermissions('quotes.view')
  @Get('packages')
  listPkg(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    return this.svc.listPackages(u, branchId);
  }

  @RequirePermissions('quotes.view')
  @Get('packages/all')
  listAllPkg(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    return this.svc.listAllPackages(u, branchId);
  }

  @RequirePermissions('settings.manage')
  @Patch('packages/:id')
  updatePkg(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.svc.updatePackage(u, id, dto);
  }

  @RequirePermissions('settings.manage')
  @Delete('packages/:id')
  removePkg(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.removePackage(u, id);
  }

  @RequirePermissions('quotes.create')
  @Post('quotes')
  createQuote(@CurrentUser() u: AuthUser, @Body() dto: CreateQuoteDto) {
    return this.svc.createQuote(u, dto);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('quotes/public/:id')
  getPublicQuote(@Param('id') id: string, @Query('token') token?: string) {
    return this.svc.getPublicQuote(id, token);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('quotes/public/:id/respond')
  customerRespondQuote(
    @Param('id') id: string,
    @Body() b: { action: 'accept' | 'reject'; feedback?: string; token?: string },
    @Query('token') queryToken?: string,
  ) {
    return this.svc.customerRespondQuote(id, b.action, b.feedback, b.token || queryToken);
  }

  @RequirePermissions('quotes.view')
  @Get('quotes')
  listQuotes(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string): Promise<any[]> {
    return this.svc.listQuotes(u, branchId);
  }

  @RequirePermissions('quotes.view')
  @Get('quotes/:id')
  getQuote(@CurrentUser() u: AuthUser, @Param('id') id: string): Promise<any> {
    return this.svc.getQuote(u, id);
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
  @Get('contracts')
  contracts(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.svc.listContracts(u, q);
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/exceptions')
  exceptions(@CurrentUser() u: AuthUser) {
    return this.svc.exceptionQueue(u);
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/:id')
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.getBooking(u, id);
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/:id/timeline')
  timeline(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.bookingTimeline(u, id);
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/:id/evidence-chain')
  evidenceChain(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.evidenceChain(u, id);
  }

  @RequirePermissions('bookings.edit')
  @Post('bookings/:id/delivery/:action')
  deliveryAction(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() body: { otp?: string; notes?: string },
  ) {
    return this.svc.deliveryAction(u, id, action, body?.otp, body?.notes);
  }

  @RequirePermissions('bookings.edit')
  @Post('bookings/:id/transition')
  transition(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: TransitionBookingDto) {
    return this.svc.transition(u, id, dto.to, dto.reason, dto.clientActionId);
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/:id/event-checklist')
  getEventChecklist(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.getEventChecklist(u, id);
  }

  @RequirePermissions('bookings.edit')
  @Put('bookings/:id/event-checklist')
  saveEventChecklist(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { items?: unknown },
  ) {
    return this.svc.saveEventChecklist(u, id, body?.items);
  }

  @RequirePermissions('bookings.edit')
  @Post('bookings/:id/event-checklist/defaults')
  resetEventChecklist(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.resetEventChecklist(u, id);
  }

  @RequirePermissions('drivers.assign')
  @RequirePermissions('bookings.edit')
  @Patch('bookings/:id/manifest')
  updateManifest(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { manifest: Record<string, any>[]; note?: string },
  ) {
    return this.svc.updateManifest(u, id, body?.manifest, body?.note);
  }

  @RequirePermissions('drivers.assign')
  @Patch('bookings/:id/assign')
  assign(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { vehicleId?: string; driverId?: string; force?: boolean }) {
    return this.svc.assignVehicleDriver(u, id, b.vehicleId, b.driverId, b.force === true);
  }

  @RequirePermissions('drivers.assign')
  @Get('bookings/:id/assignment-options')
  assignmentOptions(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.assignmentOptions(u, id);
  }

  @RequirePermissions('drivers.assign')
  @Get('bookings/:id/assignment-impact')
  assignmentImpact(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Query('vehicleId') vehicleId?: string,
    @Query('driverId') driverId?: string,
  ) {
    return this.svc.assignmentImpact(u, id, vehicleId, driverId);
  }

  @RequirePermissions('payments.manage')
  @Post('bookings/:id/deposit')
  setDeposit(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() b: { action: 'hold' | 'release' | 'forfeit'; amount?: number; notes?: string },
  ) {
    return this.svc.setBookingDeposit(u, id, b.action, b.amount, b.notes);
  }

  @RequirePermissions('bookings.view')
  @Get('recurring-bookings')
  listRecurring(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.recurring.list(u, q);
  }

  @RequirePermissions('bookings.view')
  @Get('recurring-bookings/roster')
  rosterRecurring(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.recurring.roster(u, q);
  }

  @RequirePermissions('bookings.create')
  @Post('recurring-bookings')
  createRecurring(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.recurring.create(u, dto);
  }

  @RequirePermissions('bookings.edit')
  @Patch('recurring-bookings/:id')
  updateRecurring(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.recurring.update(u, id, dto || {});
  }

  @RequirePermissions('bookings.create')
  @Post('recurring-bookings/:id/generate')
  generateRecurring(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.recurring.generate(u, id);
  }

  @RequirePermissions('bookings.edit')
  @Delete('recurring-bookings/:id')
  cancelRecurring(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.recurring.cancel(u, id);
  }

  @RequirePermissions('bookings.view')
  @Get('waitlist')
  listWaitlist(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.waitlist.list(u, q);
  }

  @RequirePermissions('bookings.create')
  @Post('waitlist')
  addWaitlist(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.waitlist.add(u, dto);
  }

  @RequirePermissions('bookings.edit')
  @Post('waitlist/:id/convert')
  convertWaitlist(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: { bookingId?: string }) {
    return this.waitlist.convert(u, id, body?.bookingId || '');
  }

  @RequirePermissions('bookings.edit')
  @Delete('waitlist/:id')
  cancelWaitlist(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.waitlist.cancel(u, id);
  }

  @RequirePermissions('bookings.view')
  @Get('availability/dashboard')
  dashboard(@CurrentUser() u: AuthUser, @Query() q: any) {
    const from = q.from ? new Date(q.from) : new Date();
    const to = q.to ? new Date(q.to) : new Date(Date.now() + 7 * 24 * 3600 * 1000);
    return this.svc.getAvailabilityDashboard(u, from, to, q.branchId);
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
      undefined,
      u,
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
  @RequirePermissions('bookings.edit')
  @Post('bookings/:id/esign/start')
  startEsign(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.startEsign(u, id);
  }

  @RequirePermissions('bookings.edit')
  @Post('bookings/:id/esign/complete')
  completeEsign(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() b: { signatureDataUrl: string; otpVerified?: boolean },
    @Req() req: any,
  ) {
    return this.svc.completeEsign(u, id, b?.signatureDataUrl, {
      ip: req?.ip,
      userAgent: req?.headers?.['user-agent'],
      otpVerified: b?.otpVerified,
    });
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/:id/esign')
  getEsign(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.getEsign(u, id);
  }

  @RequirePermissions('bookings.edit')
  @Post('bookings/:id/contract/sign')
  signContract(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { signatureDataUrl: string }, @Req() req: any) {
    const clientIp = req.ip || req.headers['x-forwarded-for'] || '127.0.0.1';
    return this.svc.signContract(u, id, b.signatureDataUrl, String(clientIp), String(req.headers['user-agent'] || ''));
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/:id/contract/archive')
  getContractArchive(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.getContractArchive(u, id);
  }

  @RequirePermissions('bookings.view')
  @Get('bookings/:id/contract/archive/verify')
  verifyContractArchive(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.svc.verifyContractArchive(u, id);
  }

  @RequirePermissions('inspection.verify')
  @Post('bookings/qr-verify')
  verifyQrPass(@CurrentUser() u: AuthUser, @Body() b: { qrPassCode: string; purpose?: 'pickup' | 'return' }) {
    if (!u?.companyId) throw new UnauthorizedException('Authentication required');
    if (!b?.qrPassCode) throw new BadRequestException('qrPassCode is required');
    return this.svc.verifyQrPass(u, b.qrPassCode, b.purpose);
  }
}

