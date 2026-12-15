import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { FleetOpsService } from './fleet-ops.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('fleet-ops')
@ApiBearerAuth()
@RequireFeature('assetClasses10')
@Controller()
export class FleetOpsController {
  constructor(private readonly ops: FleetOpsService) {}

  @RequirePermissions('vehicles.view')
  @Get('fleet-ops/summary')
  summary(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.fleetOpsSummary(u, q);
  }

  // Maintenance plans
  @RequirePermissions('vehicles.view')
  @Get('maintenance-plans')
  listPlans(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listMaintenancePlans(u, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('maintenance-plans/due')
  duePlans(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.dueMaintenancePlans(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('maintenance-plans')
  createPlan(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createMaintenancePlan(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('maintenance-plans/:id')
  updatePlan(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updateMaintenancePlan(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('maintenance-plans/:id')
  deletePlan(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.deleteMaintenancePlan(u, id);
  }

  @RequirePermissions('vehicles.manage')
  @Post('maintenance-plans/generate-due')
  generateDueWorkOrders(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.generateDueWorkOrders(u, dto || {});
  }

  // Work orders (global list; create/complete remain on /vehicles/:id/work-orders)
  @RequirePermissions('vehicles.view')
  @Get('work-orders')
  listWorkOrders(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listWorkOrders(u, q);
  }

  // Fuel
  @RequirePermissions('vehicles.view')
  @Get('fuel-logs')
  listFuel(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listFuelLogs(u, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('fuel-logs/efficiency')
  efficiency(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.fuelEfficiency(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('fuel-logs')
  createFuel(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createFuelLog(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('fuel-logs/:id')
  updateFuel(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updateFuelLog(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('fuel-logs/:id')
  deleteFuel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.deleteFuelLog(u, id);
  }

  // Tyres
  @RequirePermissions('vehicles.view')
  @Get('tyres')
  listTyres(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listTyres(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('tyres')
  createTyre(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createTyre(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('tyres/:id')
  updateTyre(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updateTyre(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Post('tyres/:id/rotate')
  rotateTyre(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.rotateTyre(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('tyres/:id')
  deleteTyre(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.deleteTyre(u, id);
  }

  // Breakdown / incident tickets
  @RequirePermissions('vehicles.view')
  @Get('incidents')
  listIncidents(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listIncidents(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('incidents')
  createIncident(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createIncident(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('incidents/:id')
  updateIncident(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updateIncident(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Post('incidents/:id/escalate')
  escalateIncident(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.escalateIncident(u, id, dto || {});
  }

  @RequirePermissions('vehicles.manage')
  @Post('incidents/:id/tow')
  assignIncidentTow(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.assignIncidentTow(u, id, dto || {});
  }

  @RequirePermissions('vehicles.manage')
  @Post('incidents/:id/resolve')
  resolveIncident(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.resolveIncident(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('incidents/:id')
  deleteIncident(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.deleteIncident(u, id);
  }

  // Insurance claims
  @RequirePermissions('vehicles.view')
  @Get('insurance-claims')
  listInsuranceClaims(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listInsuranceClaims(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('insurance-claims')
  createInsuranceClaim(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createInsuranceClaim(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('insurance-claims/:id')
  updateInsuranceClaim(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updateInsuranceClaim(u, id, dto);
  }

  @RequirePermissions('vehicles.view')
  @Get('insurance-settlements')
  listInsuranceSettlements(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listInsuranceSettlements(u, q);
  }

  // Vendors
  @RequirePermissions('vehicles.view')
  @Get('vendors')
  listVendors(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listVendors(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vendors')
  createVendor(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createVendor(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('vendors/:id')
  updateVendor(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updateVendor(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('vendors/:id')
  deleteVendor(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.deleteVendor(u, id);
  }

  @RequirePermissions('vehicles.view')
  @Get('vendors/:id/scorecard')
  vendorScorecard(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.vendorScorecard(u, id);
  }

  // Purchase orders / procurement
  @RequirePermissions('vehicles.view')
  @Get('purchase-orders')
  listPurchaseOrders(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listPurchaseOrders(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('purchase-orders')
  createPurchaseOrder(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createPurchaseOrder(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('purchase-orders/:id')
  updatePurchaseOrder(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updatePurchaseOrder(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Post('purchase-orders/:id/invoice')
  matchPurchaseOrderInvoice(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.matchPurchaseOrderInvoice(u, id, dto || {});
  }

  // Parts catalogue
  @RequirePermissions('vehicles.view')
  @Get('parts')
  listParts(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listParts(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('parts')
  createPart(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createPart(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('parts/:id')
  updatePart(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updatePart(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('parts/:id')
  deletePart(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.deletePart(u, id);
  }

  // Telematics devices / adapters / positions
  @RequirePermissions('vehicles.manage')
  @Post('telematics/ingest')
  ingest(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.ingestTelematics(u, dto);
  }

  @Public()
  @Post('telematics/device-ingest')
  deviceIngest(@Body() dto: any) {
    return this.ops.ingestDeviceTelematics(dto);
  }

  @RequirePermissions('vehicles.view')
  @Get('telematics/devices')
  devices(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listTelematicsDevices(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('telematics/devices')
  createDevice(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createTelematicsDevice(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('telematics/devices/:id')
  updateDevice(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updateTelematicsDevice(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('telematics/devices/:id')
  deleteDevice(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.deleteTelematicsDevice(u, id);
  }

  @RequirePermissions('vehicles.view')
  @Get('telematics/rules')
  rules(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.getTelematicsRules(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('telematics/rules')
  updateRules(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.upsertTelematicsRules(u, dto || {});
  }

  @RequirePermissions('vehicles.view')
  @Get('geofences')
  geofences(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listGeofences(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('geofences')
  createGeofence(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.ops.createGeofence(u, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('geofences/:id')
  updateGeofence(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updateGeofence(u, id, dto);
  }

  @RequirePermissions('vehicles.manage')
  @Delete('geofences/:id')
  deleteGeofence(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.deleteGeofence(u, id);
  }

  @RequirePermissions('vehicles.view')
  @Get('telematics/alerts')
  alerts(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listTelematicsAlerts(u, q);
  }

  @RequirePermissions('vehicles.manage')
  @Patch('telematics/alerts/:id')
  updateAlert(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.updateTelematicsAlert(u, id, dto);
  }

  @RequirePermissions('vehicles.view')
  @Get('telematics/live')
  live(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.liveTelematicsMap(u, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('telematics/scores')
  scores(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.telematicsScores(u, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('vehicles/:id/telematics')
  listTelematics(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.ops.listTelematics(u, id);
  }

  @RequirePermissions('vehicles.view')
  @Get('vehicles/:id/telematics/replay')
  replay(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query() q: any) {
    return this.ops.telematicsReplay(u, id, q);
  }

  @RequirePermissions('vehicles.manage')
  @Post('vehicles/:id/immobilizer')
  immobilizer(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.ops.sendImmobilizerCommand(u, id, dto || {});
  }

  @Public()
  @Post('telematics/command-ack')
  commandAck(@Body() dto: any) {
    return this.ops.acknowledgeTelematicsCommand(dto || {});
  }

  @RequirePermissions('vehicles.view')
  @Get('telematics/commands')
  commands(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.ops.listTelematicsCommands(u, q || {});
  }

  @RequirePermissions('vehicles.view')
  @Get('telematics/status')
  status(@CurrentUser() u: AuthUser) {
    return this.ops.telematicsStatus(u);
  }
}
