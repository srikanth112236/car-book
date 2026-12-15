import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FleetService } from './fleet.service';
import { CreateDriverDto, CreateRideDto, CreateVehicleDto, RideActionDto, UpdateVehicleDto } from './dto/fleet.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';
import { AssetClassRegistryService } from './asset-class-registry.service';
import { AssetClassReadinessService } from './asset-class-readiness.service';
import { FleetComplianceService } from './fleet-compliance.service';

@ApiTags('fleet')
@ApiBearerAuth()
@RequireFeature('assetClasses10')
@Controller()
export class FleetController {
  constructor(
    private fleet: FleetService,
    private assetClasses: AssetClassRegistryService,
    private readiness: AssetClassReadinessService,
    private compliance: FleetComplianceService,
  ) {}

  @RequirePermissions('vehicles.view')
  @Get('project-sites')
  listProjectSites(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.fleet.listProjectSites(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('project-sites')
  createProjectSite(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.fleet.createProjectSite(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('project-sites/:id')
  updateProjectSite(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.fleet.updateProjectSite(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('project-sites/:id')
  deleteProjectSite(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.deleteProjectSite(u, id);
  }

  @RequirePermissions('vehicles.view')
  @Get('asset-classes')
  listAssetClasses(@CurrentUser() u: AuthUser) {
    return this.assetClasses.list(u.companyId);
  }

  @RequirePermissions('vehicles.view')
  @Get('asset-classes/readiness')
  assetClassReadiness(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.readiness.list(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('asset-classes/:code/seed')
  seedAssetClass(@CurrentUser() u: AuthUser, @Param('code') code: string, @Query() q: any) {
    return this.readiness.seed(u, code, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('asset-classes/:code')
  getAssetClass(@CurrentUser() u: AuthUser, @Param('code') code: string) {
    return this.assetClasses.get(u.companyId, code);
  }

  @RequirePermissions('vehicles.view')
  @Get('asset-classes/:code/readiness')
  assetClassReadinessOne(@CurrentUser() u: AuthUser, @Param('code') code: string, @Query() q: any) {
    return this.readiness.get(u, code, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('compliance/summary')
  complianceSummary(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    return this.compliance.summary(u, branchId);
  }

  @RequirePermissions('vehicles.view')
  @RequirePermissions('vehicles.view')
  @Get('compliance/templates')
  complianceTemplates(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.compliance.listTemplates(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('compliance/templates/seed-defaults')
  seedComplianceTemplates(@CurrentUser() u: AuthUser) {
    return this.compliance.seedDefaultTemplates(u);
  }

  @RequirePermissions('vehicles.manage')
  @Post('compliance/templates')
  upsertComplianceTemplate(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.compliance.upsertTemplate(u, dto);
  }

  @RequirePermissions('vehicle.documents')
  @Get('compliance/documents')
  complianceDocuments(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.compliance.listDocuments(u, q);
  }

  @RequirePermissions('vehicle.documents')
  @Get('compliance/assets')
  complianceAssets(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.compliance.listAssets(u, q);
  }

  @RequirePermissions('vehicle.documents')
  @Post('compliance/documents')
  upsertComplianceDocument(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.compliance.upsertDocument(u, dto);
  }

  @RequirePermissions('vehicle.documents')
  @Patch('compliance/documents/:id')
  reviseComplianceDocument(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.compliance.reviseDocument(u, id, dto);
  }

  @RequirePermissions('vehicle.documents')
  @Delete('compliance/documents/:id')
  deleteComplianceDocument(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body?: { reason?: string },
  ) {
    return this.compliance.deleteDocument(u, id, body?.reason);
  }

  @RequirePermissions('vehicle.documents')
  @Get('compliance/expiring')
  complianceExpiring(@CurrentUser() u: AuthUser, @Query('days') days?: string) {
    return this.compliance.expiring(u, Number(days) || 30);
  }

  @RequirePermissions('vehicles.view')
  @Get('compliance/renewal-tasks')
  renewalTasks(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.compliance.listRenewalTasks(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('compliance/renewal-tasks/generate')
  generateRenewalTasks(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.compliance.generateRenewalTasks(u, body || {});
  }

  @RequirePermissions('vehicles.manage')
  @Patch('compliance/renewal-tasks/:id')
  updateRenewalTask(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    return this.compliance.updateRenewalTask(u, id, body || {});
  }

  @RequirePermissions('vehicles.manage')
  @Post('compliance/renewal-tasks/escalate-overdue')
  escalateRenewalTasks(@CurrentUser() u: AuthUser) {
    return this.compliance.escalateOverdueRenewalTasks(u);
  }

  @RequirePermissions('vehicles.view')
  @Get('compliance/audit-packs')
  complianceAuditPacks(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.compliance.listAuditPacks(u, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('compliance/audit-packs/:id')
  complianceAuditPackById(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.compliance.getAuditPack(u, id);
  }

  @RequirePermissions('vehicles.manage')
  @Post('compliance/audit-packs/:id/legal-hold')
  complianceAuditPackLegalHold(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    return this.compliance.setAuditPackLegalHold(u, id, body || {});
  }

  @RequirePermissions('vehicles.view')
  @Get('compliance/audit-pack')
  complianceAuditPack(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.compliance.auditPack(u, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('compliance/qualification-rules')
  qualificationRules(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.compliance.listQualificationRules(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('compliance/qualification-rules')
  upsertQualificationRule(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.compliance.upsertQualificationRule(u, body || {});
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicles/:id/compliance')
  upsertCompliance(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() dto: any,
  ) {
    return this.compliance.upsertVehicleDocument(u, id, dto);
  }

  // ---- Catalogue (server-persisted categories & features) ----
  @RequirePermissions('vehicles.view')
  @Get('vehicle-categories')
  listCategories(@CurrentUser() u: AuthUser) {
    return this.fleet.listVehicleCategories(u);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicle-categories')
  createCategory(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.fleet.createVehicleCategory(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('vehicle-categories/:id')
  updateCategory(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.fleet.updateVehicleCategory(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('vehicle-categories/:id')
  deleteCategory(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.deleteVehicleCategory(u, id);
  }

  @RequirePermissions('vehicles.view')
  @Get('vehicle-features')
  listFeatures(@CurrentUser() u: AuthUser) {
    return this.fleet.listVehicleFeatures(u);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicle-features')
  createFeature(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.fleet.createVehicleFeature(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('vehicle-features/:id')
  updateFeature(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.fleet.updateVehicleFeature(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('vehicle-features/:id')
  deleteFeature(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.deleteVehicleFeature(u, id);
  }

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
  @Get('fleet/health')
  fleetHealth(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string) {
    return this.fleet.fleetHealth(u, branchId);
  }

  @RequirePermissions('vehicles.view')
  @Get('vehicles/:id')
  getVehicle(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.getVehicle(u, id);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('vehicles/:id')
  updateVehicle(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateVehicleDto) {
    return this.fleet.updateVehicle(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicles/:id/transfer')
  transferVehicle(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { branchId?: string; projectSiteId?: string; reason?: string },
  ) {
    return this.fleet.transferVehicle(u, id, body || {});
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
  @Delete('vehicles/:id')
  deleteVehicleRest(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.deleteVehicle(u, id);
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

  @RequirePermissions('vehicles.view')
  @Get('vehicles/:id/blocks')
  listBlocks(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.listBlocks(u, id);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicles/:id/blocks')
  createBlock(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.fleet.createBlock(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('blocks/:id')
  deleteBlock(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.deleteBlock(u, id);
  }

  @RequirePermissions('vehicles.view')
  @Get('vehicles/:id/work-orders')
  listWorkOrders(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.listWorkOrders(u, id);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicles/:id/work-orders')
  createWorkOrder(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.fleet.createWorkOrder(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('work-orders/:id')
  updateWorkOrder(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.fleet.updateWorkOrder(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Post('work-orders/:id/complete')
  completeWorkOrder(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.fleet.completeWorkOrder(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Post('work-orders/:id/approve')
  approveWorkOrder(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.approveWorkOrder(u, id, true);
  }

  @RequirePermissions('vehicles.manage')
  @Post('work-orders/:id/reject')
  rejectWorkOrder(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: { reason?: string }) {
    return this.fleet.approveWorkOrder(u, id, false, dto?.reason);
  }

  @RequirePermissions('drivers.view')
  @Get('drivers')
  listDrivers(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.fleet.listDrivers(u, q);
  }

  @RequirePermissions('drivers.assign')
  @Get('drivers/eligible')
  eligible(@CurrentUser() u: AuthUser, @Query('branchId') branchId?: string, @Query('assetClass') assetClass?: string) {
    return this.fleet.eligibleDrivers(u.companyId, branchId, assetClass);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me')
  getDriverMe(@CurrentUser() u: AuthUser) {
    return this.fleet.getDriverMe(u);
  }

  @RequirePermissions('driver.duty')
  @Patch('drivers/me')
  updateDriverMe(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.fleet.updateDriverMe(u, dto);
  }

  @RequirePermissions('driver.duty')
  @Patch('drivers/me/status')
  setMyDriverStatus(@CurrentUser() u: AuthUser, @Body() b: { status: string }) {
    return this.fleet.setMyDriverStatus(u, b.status);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/readiness')
  driverReadiness(@CurrentUser() u: AuthUser) {
    return this.fleet.getDriverReadiness(u);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/safety')
  driverSafety(@CurrentUser() u: AuthUser) {
    return this.fleet.getDriverSafety(u);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/earnings')
  driverEarnings(@CurrentUser() u: AuthUser) {
    return this.fleet.driverEarnings(u);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/payroll')
  myDriverPayroll(@CurrentUser() u: AuthUser) {
    return this.fleet.getMyDriverPayroll(u);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/feedback')
  driverFeedback(@CurrentUser() u: AuthUser) {
    return this.fleet.getDriverFeedback(u);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/analytics')
  driverAnalytics(@CurrentUser() u: AuthUser) {
    return this.fleet.getDriverAnalytics(u);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/bookings/:bookingId/messages')
  driverBookingMessages(@CurrentUser() u: AuthUser, @Param('bookingId') bookingId: string) {
    return this.fleet.getDriverBookingMessages(u, bookingId);
  }

  @RequirePermissions('driver.duty')
  @Post('drivers/me/bookings/:bookingId/messages')
  sendDriverBookingMessage(
    @CurrentUser() u: AuthUser,
    @Param('bookingId') bookingId: string,
    @Body() body: { message?: string },
  ) {
    return this.fleet.sendDriverBookingMessage(u, bookingId, body?.message || '');
  }

  @RequirePermissions('driver.duty')
  @Post('drivers/me/feedback/:id/dispute')
  disputeDriverReview(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.fleet.disputeDriverReview(u, id, body?.reason || '');
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/contact/:bookingId')
  driverContact(@CurrentUser() u: AuthUser, @Param('bookingId') bookingId: string) {
    return this.fleet.getDriverContact(u, bookingId);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/roster')
  myRoster(@CurrentUser() u: AuthUser, @Query('from') from?: string) {
    return this.fleet.getMyRoster(u, from);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/swap-options')
  swapOptions(@CurrentUser() u: AuthUser) {
    return this.fleet.getDriverSwapOptions(u);
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/shift-requests')
  myShiftRequests(@CurrentUser() u: AuthUser) {
    return this.fleet.listMyShiftRequests(u);
  }

  @RequirePermissions('driver.duty')
  @Post('drivers/me/shift-requests')
  createMyShiftRequest(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.fleet.createMyShiftRequest(u, body || {});
  }

  @RequirePermissions('drivers.manage')
  @Get('drivers/shift-requests')
  listShiftRequests(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.fleet.listShiftRequests(u, q || {});
  }

  @RequirePermissions('drivers.manage')
  @Patch('drivers/shift-requests/:id')
  updateShiftRequest(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    return this.fleet.updateShiftRequest(u, id, body || {});
  }

  @RequirePermissions('driver.payroll')
  @Get('drivers/payroll')
  listDriverPayroll(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.fleet.listDriverPayrolls(u, q || {});
  }

  @RequirePermissions('driver.payroll')
  @Post('drivers/payroll/generate')
  generateDriverPayroll(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.fleet.generateDriverPayroll(u, body || {});
  }

  @RequirePermissions('driver.payroll')
  @Post('drivers/payroll/:id/payout')
  payoutDriverPayroll(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.payoutDriverPayroll(u, id);
  }

  @RequirePermissions('driver.payroll')
  @Patch('drivers/payroll/:id')
  updateDriverPayroll(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    return this.fleet.updateDriverPayroll(u, id, body || {});
  }

  @RequirePermissions('driver.duty')
  @Post('drivers/me/sos')
  driverSos(@CurrentUser() u: AuthUser, @Body() body: { type?: string; notes?: string; location?: string }) {
    return this.fleet.driverSos(u, body || {});
  }

  @RequirePermissions('driver.duty')
  @Get('drivers/me/allowances')
  myAllowances(@CurrentUser() u: AuthUser, @Query('month') month?: string) {
    return this.fleet.listMyAllowances(u, month);
  }

  @RequirePermissions('driver.duty')
  @Post('drivers/me/allowances')
  claimAllowance(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.fleet.claimMyAllowance(u, body || {});
  }

  @RequirePermissions('driver.payroll')
  @Get('drivers/allowances')
  listAllowances(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.fleet.listAllowances(u, q || {});
  }

  @RequirePermissions('driver.payroll')
  @Patch('drivers/allowances/:id')
  updateAllowance(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    return this.fleet.updateAllowance(u, id, body || {});
  }

  @RequirePermissions('driver.duty')
  @Post('drivers/me/return-inspection')
  submitReturnInspection(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.fleet.submitMyReturnInspection(u, body || {});
  }

  @RequirePermissions('driver.duty')
  @Post('drivers/me/incidents')
  reportIncident(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.fleet.reportDriverIncident(u, body || {});
  }

  @RequirePermissions('drivers.view')
  @Get('drivers/:id/timeline')
  driverTimeline(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.fleet.getDriverTimeline(u, id);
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

  @RequireFeature('dispatchDriverDuty')
  @RequirePermissions('bookings.view')
  @Get('dispatch/board')
  board(@CurrentUser() u: AuthUser) {
    return this.fleet.dispatchBoard(u);
  }
}
