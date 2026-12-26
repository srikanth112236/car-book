import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Vehicle, VehicleSchema } from './schemas/vehicle.schema';
import { Driver, DriverSchema } from './schemas/driver.schema';
import { DriverAllowance, DriverAllowanceSchema } from './schemas/driver-allowance.schema';
import { DriverPayroll, DriverPayrollSchema } from './schemas/driver-payroll.schema';
import { CustomerReview, CustomerReviewSchema } from '../portal/schemas/customer-review.schema';
import { BookingMessage, BookingMessageSchema } from '../portal/schemas/booking-message.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { DriverShiftRequest, DriverShiftRequestSchema } from './schemas/driver-shift-request.schema';
import { DriverRosterOverride, DriverRosterOverrideSchema } from './schemas/driver-roster-override.schema';
import { VehicleCategory, VehicleCategorySchema } from './schemas/vehicle-category.schema';
import { VehicleFeature, VehicleFeatureSchema } from './schemas/vehicle-feature.schema';
import { MaintenanceOrder, MaintenanceOrderSchema } from './schemas/maintenance-order.schema';
import { AssetClassRegistry, AssetClassRegistrySchema } from './schemas/asset-class-registry.schema';
import { ComplianceTemplate, ComplianceTemplateSchema } from './schemas/compliance-template.schema';
import { ComplianceDocument, ComplianceDocumentSchema } from './schemas/compliance-document.schema';
import { ComplianceRenewalTask, ComplianceRenewalTaskSchema } from './schemas/compliance-renewal-task.schema';
import { DriverQualificationRule, DriverQualificationRuleSchema } from './schemas/driver-qualification-rule.schema';
import { VehicleBlock, VehicleBlockSchema } from './schemas/vehicle-block.schema';
import { ProjectSite, ProjectSiteSchema } from './schemas/project-site.schema';
import { MaintenancePlan, MaintenancePlanSchema } from './schemas/maintenance-plan.schema';
import { FuelLog, FuelLogSchema } from './schemas/fuel-log.schema';
import { Tyre, TyreSchema } from './schemas/tyre.schema';
import { VehicleIncident, VehicleIncidentSchema } from './schemas/vehicle-incident.schema';
import { InsuranceClaim, InsuranceClaimSchema } from './schemas/insurance-claim.schema';
import { Vendor, VendorSchema } from './schemas/vendor.schema';
import { Part, PartSchema } from './schemas/part.schema';
import { PurchaseOrder, PurchaseOrderSchema } from './schemas/purchase-order.schema';
import { TelematicsPosition, TelematicsPositionSchema } from './schemas/telematics-position.schema';
import { TelematicsDevice, TelematicsDeviceSchema } from './schemas/telematics-device.schema';
import { TelematicsAlert, TelematicsAlertSchema } from './schemas/telematics-alert.schema';
import { Geofence, GeofenceSchema } from './schemas/geofence.schema';
import { TelematicsCommand, TelematicsCommandSchema } from './schemas/telematics-command.schema';
import { TelematicsRule, TelematicsRuleSchema } from './schemas/telematics-rule.schema';
import { ComplianceAuditPack, ComplianceAuditPackSchema } from './schemas/compliance-audit-pack.schema';
import { Upload, UploadSchema } from '../uploads/schemas/upload.schema';
import { Expense, ExpenseSchema } from '../finance/schemas/expense.schema';
import { InsuranceSettlement, InsuranceSettlementSchema } from '../finance/schemas/insurance-settlement.schema';
import { RateCard, RateCardSchema } from '../bookings/schemas/rate-card.schema';
import { InspectionTemplate, InspectionTemplateSchema } from '../inspections/schemas/inspection-template.schema';
import { AssetClassRegistryService } from './asset-class-registry.service';
import { AssetClassReadinessService } from './asset-class-readiness.service';
import { FleetComplianceService } from './fleet-compliance.service';
import { FLEET_RIDE_MODEL, Ride, RideSchema } from './schemas/ride.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { RolesModule } from '../roles/roles.module';
import { UploadsModule } from '../uploads/uploads.module';
import { FleetService } from './fleet.service';
import { FleetController } from './fleet.controller';
import { FleetOpsService } from './fleet-ops.service';
import { PayrollPayoutGateway } from './payroll-payout.provider';
import { TelematicsAdapterService } from './telematics-adapter.service';
import { FleetOpsController } from './fleet-ops.controller';
import { CounterService } from '../common/utils/counter.service';
import { SettingsModule } from '../settings/settings.module';
import { InspectionsModule } from '../inspections/inspections.module';
import { BookingStateModule } from '../bookings/booking-state.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: DriverAllowance.name, schema: DriverAllowanceSchema },
      { name: DriverPayroll.name, schema: DriverPayrollSchema },
      { name: CustomerReview.name, schema: CustomerReviewSchema },
      { name: BookingMessage.name, schema: BookingMessageSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: DriverShiftRequest.name, schema: DriverShiftRequestSchema },
      { name: DriverRosterOverride.name, schema: DriverRosterOverrideSchema },
      { name: VehicleCategory.name, schema: VehicleCategorySchema },
      { name: VehicleFeature.name, schema: VehicleFeatureSchema },
      { name: MaintenanceOrder.name, schema: MaintenanceOrderSchema },
      { name: AssetClassRegistry.name, schema: AssetClassRegistrySchema },
      { name: ComplianceTemplate.name, schema: ComplianceTemplateSchema },
      { name: ComplianceDocument.name, schema: ComplianceDocumentSchema },
      { name: ComplianceRenewalTask.name, schema: ComplianceRenewalTaskSchema },
      { name: DriverQualificationRule.name, schema: DriverQualificationRuleSchema },
      { name: VehicleBlock.name, schema: VehicleBlockSchema },
      { name: ProjectSite.name, schema: ProjectSiteSchema },
      { name: MaintenancePlan.name, schema: MaintenancePlanSchema },
      { name: FuelLog.name, schema: FuelLogSchema },
      { name: Tyre.name, schema: TyreSchema },
      { name: VehicleIncident.name, schema: VehicleIncidentSchema },
      { name: InsuranceClaim.name, schema: InsuranceClaimSchema },
      { name: InsuranceSettlement.name, schema: InsuranceSettlementSchema },
      { name: RateCard.name, schema: RateCardSchema },
      { name: InspectionTemplate.name, schema: InspectionTemplateSchema },
      { name: Vendor.name, schema: VendorSchema },
      { name: Part.name, schema: PartSchema },
      { name: PurchaseOrder.name, schema: PurchaseOrderSchema },
      { name: TelematicsPosition.name, schema: TelematicsPositionSchema },
      { name: TelematicsDevice.name, schema: TelematicsDeviceSchema },
      { name: TelematicsAlert.name, schema: TelematicsAlertSchema },
      { name: Geofence.name, schema: GeofenceSchema },
      { name: TelematicsCommand.name, schema: TelematicsCommandSchema },
      { name: TelematicsRule.name, schema: TelematicsRuleSchema },
      { name: ComplianceAuditPack.name, schema: ComplianceAuditPackSchema },
      { name: Upload.name, schema: UploadSchema },
      { name: Expense.name, schema: ExpenseSchema },
      { name: FLEET_RIDE_MODEL, schema: RideSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: User.name, schema: UserSchema },
    ]),
    RolesModule,
    UploadsModule,
    SettingsModule,
    InspectionsModule,
    BookingStateModule,
  ],
  providers: [FleetService, FleetOpsService, TelematicsAdapterService, CounterService, AssetClassRegistryService, AssetClassReadinessService, FleetComplianceService, PayrollPayoutGateway],
  controllers: [FleetController, FleetOpsController],
  exports: [FleetService, FleetOpsService, AssetClassRegistryService, AssetClassReadinessService, FleetComplianceService, MongooseModule],
})
export class FleetModule {}
