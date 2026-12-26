import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import * as crypto from 'crypto';
import * as bcrypt from 'bcryptjs';
import { Vehicle, VehicleDocument } from './schemas/vehicle.schema';
import { Driver, DriverDocument } from './schemas/driver.schema';
import { DriverAllowance, DriverAllowanceDocument } from './schemas/driver-allowance.schema';
import { DriverPayroll, DriverPayrollDocument } from './schemas/driver-payroll.schema';
import { PayrollPayoutGateway } from './payroll-payout.provider';
import { CustomerReview, CustomerReviewDocument } from '../portal/schemas/customer-review.schema';
import { BookingMessage, BookingMessageDocument } from '../portal/schemas/booking-message.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { DriverShiftRequest, DriverShiftRequestDocument } from './schemas/driver-shift-request.schema';
import { DriverRosterOverride, DriverRosterOverrideDocument } from './schemas/driver-roster-override.schema';
import { VehicleCategory, VehicleCategoryDocument } from './schemas/vehicle-category.schema';
import { VehicleFeature, VehicleFeatureDocument } from './schemas/vehicle-feature.schema';
import { MaintenanceOrder, MaintenanceOrderDocument } from './schemas/maintenance-order.schema';
import { VehicleBlock, VehicleBlockDocument } from './schemas/vehicle-block.schema';
import { ProjectSite, ProjectSiteDocument } from './schemas/project-site.schema';
import { MaintenancePlan, MaintenancePlanDocument } from './schemas/maintenance-plan.schema';
import { Part, PartDocument } from './schemas/part.schema';
import { Expense, ExpenseDocument } from '../finance/schemas/expense.schema';
import { BranchConfigService } from '../settings/branch-config.service';
import { FLEET_RIDE_MODEL, Ride, RideDocument } from './schemas/ride.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { VehicleIncident, VehicleIncidentDocument, INCIDENT_TYPES } from './schemas/vehicle-incident.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { RolesService } from '../roles/roles.service';
import { CreateDriverDto, CreateRideDto, CreateVehicleDto, RideActionDto, UpdateVehicleDto } from './dto/fleet.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import {
  applyBranchFence,
  assertBranchAccess,
  assertResourceBranch,
  assertSameCompany,
  branchFenceOr,
  canAccessAnyBranch,
  mergeOrFilter,
  toPaged,
} from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { EventsService } from '../events/events.service';
import { StorageProvider } from '../uploads/storage.provider';
import { QuotaService } from '../common/utils/quota.service';
import { AssetClassRegistryService } from './asset-class-registry.service';
import { FleetComplianceService } from './fleet-compliance.service';
import { AssetAllocationService } from '../common/allocation/asset-allocation.service';
import { InspectionsService } from '../inspections/inspections.service';
import { BookingStateService } from '../bookings/booking-state.service';

@Injectable()
export class FleetService {
  constructor(
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private drivers: Model<DriverDocument>,
    @InjectModel(DriverAllowance.name) private allowances: Model<DriverAllowanceDocument>,
    @InjectModel(DriverPayroll.name) private payrolls: Model<DriverPayrollDocument>,
    @InjectModel(CustomerReview.name) private reviews: Model<CustomerReviewDocument>,
    @InjectModel(BookingMessage.name) private bookingMessages: Model<BookingMessageDocument>,
    @InjectModel(CompanySettings.name) private companySettings: Model<CompanySettingsDocument>,
    @InjectModel(DriverShiftRequest.name) private shiftRequests: Model<DriverShiftRequestDocument>,
    @InjectModel(DriverRosterOverride.name) private rosterOverrides: Model<DriverRosterOverrideDocument>,
    @InjectModel(VehicleCategory.name) private categories: Model<VehicleCategoryDocument>,
    @InjectModel(VehicleFeature.name) private features: Model<VehicleFeatureDocument>,
    @InjectModel(MaintenanceOrder.name) private workOrders: Model<MaintenanceOrderDocument>,
    @InjectModel(VehicleBlock.name) private blocks: Model<VehicleBlockDocument>,
    @InjectModel(ProjectSite.name) private projectSites: Model<ProjectSiteDocument>,
    @InjectModel(MaintenancePlan.name) private maintenancePlans: Model<MaintenancePlanDocument>,
    @InjectModel(Part.name) private parts: Model<PartDocument>,
    @InjectModel(Expense.name) private expenses: Model<ExpenseDocument>,
    @InjectModel(FLEET_RIDE_MODEL) private rides: Model<RideDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(VehicleIncident.name) private incidents: Model<VehicleIncidentDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    private rolesService: RolesService,
    private counters: CounterService,
    private events: EventsService,
    private storage: StorageProvider,
    private quotas: QuotaService,
    private assetClasses: AssetClassRegistryService,
    private compliance: FleetComplianceService,
    private auditLog: AuditLogService,
    private branchConfig: BranchConfigService,
    private readonly allocations: AssetAllocationService,
    private readonly state: BookingStateService,
    private readonly inspections: InspectionsService,
    private readonly payrollPayout: PayrollPayoutGateway,
    @InjectConnection() private readonly conn: Connection,
  ) {}

  private hasPermission(user: AuthUser, permission: string) {
    return (
      user.isTenantAdmin === true ||
      (user.permissions || []).includes('*') ||
      (user.permissions || []).includes(permission)
    );
  }

  private canSeeDriverBank(user: AuthUser) {
    return (
      this.hasPermission(user, 'driver.payroll') ||
      this.hasPermission(user, 'finance.manage') ||
      this.hasPermission(user, 'payments.manage')
    );
  }

  private canSeeDriverIdentity(user: AuthUser) {
    return this.hasPermission(user, 'drivers.manage') || this.hasPermission(user, 'kyc.view');
  }

  private canSeeVehicleDocuments(user: AuthUser) {
    return this.hasPermission(user, 'vehicle.documents') || this.hasPermission(user, 'vehicles.manage');
  }

  private sanitizeDriver(user: AuthUser, driver: any) {
    if (!driver) return driver;
    const out = { ...driver };
    delete out.temporaryPassword;
    delete out.username;
    if (!this.canSeeDriverBank(user)) {
      delete out.bankAccountNumber;
      delete out.ifscCode;
      delete out.baseSalary;
      delete out.hourlyRate;
      delete out.payStructure;
    }
    if (!this.canSeeDriverIdentity(user)) {
      delete out.licenseNumber;
      delete out.aadhaarNumber;
      delete out.dob;
      delete out.address;
      delete out.emergencyContactName;
      delete out.emergencyContactPhone;
      delete out.policeVerificationRef;
      delete out.licenseDocUrl;
      delete out.aadhaarDocUrl;
      delete out.pccDocUrl;
      delete out.badgeDocUrl;
      delete out.documents;
    }
    return out;
  }

  private sanitizeVehicle(user: AuthUser, vehicle: any) {
    if (!vehicle) return vehicle;
    const out = { ...vehicle };
    if (!this.canSeeVehicleDocuments(user)) {
      delete out.documents;
      delete out.maintenance;
      delete out.notes;
    } else if (Array.isArray(out.documents) && out.documents.length) {
      // Stored documents keep a stable fileRef; signed URLs are generated on
      // read so compliance documents never expire in the database.
      out.documents = out.documents.map((doc: any) => {
        if (!doc?.fileRef) return doc;
        let ref = String(doc.fileRef);
        const legacy = ref.match(/\/media\/private\/(.+?)(?:\?|$)/);
        if (legacy) ref = `private/${legacy[1]}`;
        if (!ref.startsWith('private/')) return { ...doc, fileRef: ref };
        return {
          ...doc,
          fileRef: ref,
          url: this.storage.signedPrivateUrl(ref, undefined, vehicle.companyId),
        };
      });
    }
    return out;
  }

  private async defaultBranchId(companyId: string) {
    const branch: any = await this.vehicles.db.collection('branches').findOne(
      { companyId, status: 'active', active: true },
      { sort: { isDefault: -1, createdAt: 1 } },
    );
    return branch ? String(branch._id) : undefined;
  }

  // ---- Catalogues (server-persisted, tenant-scoped) ----
  private async ensureCategoryDefaults(companyId: string) {
    const count = await this.categories.countDocuments({ companyId });
    if (count > 0) return;
    const defaults = [
      { name: 'SUV & Crossover', code: 'SUV', description: 'Spacious 5/7-seater SUVs', baseDailyRate: 3500, transmission: 'Automatic', seats: 7, assetClass: 'car' },
      { name: 'Executive Sedan', code: 'SEDAN', description: 'Comfortable city and highway sedans', baseDailyRate: 2200, transmission: 'Automatic', seats: 5, assetClass: 'car' },
      { name: 'Economy Hatchback', code: 'HATCH', description: 'Compact city hatchbacks', baseDailyRate: 1500, transmission: 'Manual', seats: 4, assetClass: 'car' },
      { name: 'Luxury Prestige', code: 'LUX', description: 'Premium luxury vehicles', baseDailyRate: 6500, transmission: 'Automatic', seats: 5, assetClass: 'car' },
      { name: 'Electric EV', code: 'EV', description: 'Zero-emission electric vehicles', baseDailyRate: 2800, transmission: 'Automatic', seats: 5, assetClass: 'car' },
      { name: 'Family Minivan', code: 'VAN', description: '8–10 seater group travel', baseDailyRate: 4200, transmission: 'Manual', seats: 8, assetClass: 'car' },
      { name: 'Tempo Traveller', code: 'TEMPO', description: '9–17 seater traveller', baseDailyRate: 5500, transmission: 'Manual', seats: 12, assetClass: 'tempo' },
      { name: 'Bus / Coach', code: 'BUS', description: '20+ seater passenger coach', baseDailyRate: 12000, transmission: 'Manual', seats: 32, assetClass: 'bus' },
      { name: 'Truck / Lorry', code: 'TRUCK', description: 'Commercial goods vehicle', baseDailyRate: 9000, transmission: 'Manual', seats: 2, assetClass: 'truck' },
      { name: 'JCB / Excavator', code: 'JCB', description: 'Earthmoving equipment (hourly)', baseDailyRate: 8000, transmission: 'Manual', seats: 1, assetClass: 'jcb' },
      { name: 'Crane', code: 'CRANE', description: 'Mobile crane (hourly/lift)', baseDailyRate: 15000, transmission: 'Manual', seats: 2, assetClass: 'crane' },
    ];
    await this.categories.insertMany(
      defaults.map((d) => ({ ...d, companyId, status: 'Active', isDefault: true })),
      { ordered: false },
    ).catch(() => null);
  }

  private async ensureFeatureDefaults(companyId: string) {
    const count = await this.features.countDocuments({ companyId });
    if (count > 0) return;
    const defaults = ['AC', 'Bluetooth', 'GPS', 'WiFi', 'USB', 'Leather seats', 'Baby seat', 'Wheelchair accessible', 'Sunroof', 'Dashcam'];
    await this.features.insertMany(
      defaults.map((name) => ({ companyId, name, status: 'Active', isDefault: true })),
      { ordered: false },
    ).catch(() => null);
  }

  async listVehicleCategories(user: AuthUser) {
    await this.ensureCategoryDefaults(user.companyId);
    return this.categories.find({ companyId: user.companyId }).sort({ name: 1 }).lean();
  }

  async createVehicleCategory(user: AuthUser, dto: any) {
    const name = String(dto?.name || '').trim();
    const code = String(dto?.code || '').trim().toUpperCase();
    if (!name || !code) throw new BadRequestException('Category name and code are required');
    return this.categories.create({
      companyId: user.companyId,
      name,
      code,
      description: dto?.description ? String(dto.description) : undefined,
      baseDailyRate: Math.max(0, Number(dto?.baseDailyRate) || 0),
      transmission: ['Automatic', 'Manual', 'Any'].includes(dto?.transmission) ? dto.transmission : 'Any',
      seats: Math.min(60, Math.max(1, Number(dto?.seats) || 5)),
      status: dto?.status === 'Inactive' ? 'Inactive' : 'Active',
      assetClass: String(dto?.assetClass || 'car'),
    });
  }

  async updateVehicleCategory(user: AuthUser, id: string, dto: any) {
    const allowed: any = {};
    for (const key of ['name', 'code', 'description', 'baseDailyRate', 'transmission', 'seats', 'status', 'assetClass']) {
      if (dto?.[key] !== undefined) allowed[key] = dto[key];
    }
    if (allowed.code) allowed.code = String(allowed.code).toUpperCase();
    if (allowed.seats !== undefined) allowed.seats = Math.min(60, Math.max(1, Number(allowed.seats) || 1));
    if (allowed.baseDailyRate !== undefined) allowed.baseDailyRate = Math.max(0, Number(allowed.baseDailyRate) || 0);
    const updated = await this.categories.findOneAndUpdate(
      { _id: id, companyId: user.companyId },
      { $set: allowed },
      { new: true },
    );
    if (!updated) throw new NotFoundException('Category not found');
    return updated;
  }

  async deleteVehicleCategory(user: AuthUser, id: string) {
    const res = await this.categories.deleteOne({ _id: id, companyId: user.companyId });
    if (!res.deletedCount) throw new NotFoundException('Category not found');
    return { success: true };
  }

  async listVehicleFeatures(user: AuthUser) {
    await this.ensureFeatureDefaults(user.companyId);
    return this.features.find({ companyId: user.companyId }).sort({ name: 1 }).lean();
  }

  async createVehicleFeature(user: AuthUser, dto: any) {
    const name = String(dto?.name || '').trim();
    if (!name) throw new BadRequestException('Feature name is required');
    return this.features.create({
      companyId: user.companyId,
      name,
      code: dto?.code ? String(dto.code).toUpperCase() : undefined,
      description: dto?.description ? String(dto.description) : undefined,
      isPopular: Boolean(dto?.isPopular),
      category: dto?.category ? String(dto.category) : undefined,
      status: dto?.status === 'Inactive' ? 'Inactive' : 'Active',
    });
  }

  async updateVehicleFeature(user: AuthUser, id: string, dto: any) {
    const allowed: any = {};
    for (const key of ['name', 'code', 'description', 'isPopular', 'category', 'status']) {
      if (dto?.[key] !== undefined) allowed[key] = dto[key];
    }
    if (allowed.code) allowed.code = String(allowed.code).toUpperCase();
    const updated = await this.features.findOneAndUpdate(
      { _id: id, companyId: user.companyId },
      { $set: allowed },
      { new: true },
    );
    if (!updated) throw new NotFoundException('Feature not found');
    return updated;
  }

  async deleteVehicleFeature(user: AuthUser, id: string) {
    const res = await this.features.deleteOne({ _id: id, companyId: user.companyId });
    if (!res.deletedCount) throw new NotFoundException('Feature not found');
    return { success: true };
  }

  // ---- Vehicles ----
  async createVehicle(user: AuthUser, dto: CreateVehicleDto) {
    await this.quotas.assertCanAdd(user.companyId, 'vehicle');
    const assetClass = dto.assetClass || 'car';
    await this.assetClasses.assertEnabled(user.companyId, assetClass);
    // Validate class-specific attributes before writing. Car fields remain
    // optional for backward compatibility; non-car classes enforce their schema.
    const attrs: any = { ...(dto.attrs ?? {}) };
    if (assetClass === 'car') {
      if (attrs.seats === undefined && dto.seats !== undefined) attrs.seats = dto.seats;
      if (attrs.fuelType === undefined && dto.fuelType) attrs.fuelType = dto.fuelType;
      if (attrs.transmission === undefined && dto.transmission) attrs.transmission = dto.transmission;
    }
    await this.assetClasses.validateAsset(user.companyId, assetClass, attrs);
    if (attrs?.siteRequired && !dto.projectSiteId) {
      throw new BadRequestException(`${assetClass} assets require a project site`);
    }
    const branchId =
      dto.branchId ||
      (!user.allBranches ? user.branchIds?.[0] : undefined) ||
      (await this.defaultBranchId(user.companyId));
    if (branchId) assertBranchAccess(user, branchId);
    if (branchId) {
      const cfg = await this.branchConfig.resolve(user.companyId, String(branchId)).catch(() => null);
      const allowed = cfg?.effective?.allowedAssetClasses;
      if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(assetClass)) {
        throw new BadRequestException(
          `Asset class '${assetClass}' is not enabled for this branch (allowed: ${allowed.join(', ')})`,
        );
      }
    }
    // `as any`: the vehicle `model` field (e.g. "Honda City") collides with
    // Mongoose 9's Model.create() options typing; runtime behavior is unchanged.
    const classDef: any = await this.assetClasses.get(user.companyId, assetClass).catch(() => null);
    return this.vehicles.create({
      companyId: user.companyId,
      ...dto,
      meterType: dto.meterType || classDef?.meterType || 'km',
      branchId,
      featureIds: dto.featureIds ?? [],
      images: dto.images ?? [],
      status: 'Available',
    } as any);
  }

  async getVehicle(user: AuthUser, id: string) {
    const v: any = await this.vehicles.findById(id).lean();
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
    assertResourceBranch(user, v.branchId);
    return this.sanitizeVehicle(user, v);
  }

  async updateVehicle(user: AuthUser, id: string, dto: UpdateVehicleDto) {
    const v: any = await this.vehicles.findById(id);
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
    assertResourceBranch(user, v.branchId);
    if (dto.branchId) assertBranchAccess(user, dto.branchId);
    const nextClass = dto.assetClass || v.assetClass || 'car';
    if (dto.assetClass) await this.assetClasses.assertEnabled(user.companyId, nextClass);
    const nextAttrs = { ...(v.attrs ?? {}), ...(dto.attrs ?? {}) };
    await this.assetClasses.validateAsset(user.companyId, nextClass, nextAttrs);
    if (nextAttrs?.siteRequired && !(dto.projectSiteId ?? v.projectSiteId)) {
      throw new BadRequestException(`${nextClass} assets require a project site`);
    }
    const targetBranchId = dto.branchId || v.branchId;
    if (targetBranchId && dto.assetClass) {
      const cfg = await this.branchConfig.resolve(user.companyId, String(targetBranchId)).catch(() => null);
      const allowed = cfg?.effective?.allowedAssetClasses;
      if (Array.isArray(allowed) && allowed.length > 0 && !allowed.includes(nextClass)) {
        throw new BadRequestException(
          `Asset class '${nextClass}' is not enabled for this branch (allowed: ${allowed.join(', ')})`,
        );
      }
    }
    Object.assign(v, dto);
    if (dto.assetClass && !dto.meterType) {
      const classDef: any = await this.assetClasses.get(user.companyId, nextClass).catch(() => null);
      if (classDef?.meterType) v.meterType = classDef.meterType;
    }
    await v.save();
    return v;
  }

  async listVehicles(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = q.status;
    if (q.assetClass) filter.assetClass = q.assetClass;
    if (q.categoryId) filter.categoryId = q.categoryId;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    if (q.search) {
      const rx = new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 100), 'i');
      mergeOrFilter(filter, [
        { registrationNumber: rx },
        { make: rx },
        { model: rx },
      ]);
    }
    const [items, total] = await Promise.all([
      this.vehicles.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.vehicles.countDocuments(filter),
    ]);
    return toPaged(items.map((v: any) => this.sanitizeVehicle(user, v)), total, page, limit);
  }

  async setVehicleStatus(user: AuthUser, id: string, status: string) {
    const v: any = await this.vehicles.findById(id);
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
    assertResourceBranch(user, v.branchId);
    v.status = status;
    await v.save();
    return v;
  }

  /**
   * Live vehicle schedule: current status, active bookings on this vehicle,
   * and exact availability for a requested trip time.
   */
  async vehicleSchedule(user: AuthUser, id: string, at?: Date) {
    const v: any = await this.vehicles.findById(id).lean();
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
    assertResourceBranch(user, v.branchId);

    const ACTIVE = [
      'Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted',
      'Driver Arrived', 'Ride Started', 'Ride In Progress',
    ];
    const active = await this.bookings
      .find({ companyId: v.companyId, vehicleId: id, status: { $in: ACTIVE } })
      .sort({ scheduledAt: 1 })
      .limit(10)
      .lean();

    const now = new Date();
    const current = (active as any[]).find((b) => {
      if (!b.scheduledAt) return ['Ride Started', 'Ride In Progress', 'Driver Arrived'].includes(b.status);
      const start = new Date(b.scheduledAt).getTime();
      return start <= now.getTime() + 4 * 3600 * 1000 && ['Ride Started', 'Ride In Progress', 'Driver Arrived', 'Driver Accepted', 'Driver Assigned', 'Confirmed'].includes(b.status);
    }) ?? null;

    // exact availability at the requested trip time (or now)
    const target = at ?? now;
    const start = new Date(target).getTime();
    const end = start + 4 * 3600 * 1000;
    const clashes = (active as any[]).filter((b) => {
      if (!b.scheduledAt) return true;
      const t = new Date(b.scheduledAt).getTime();
      return t >= start - 4 * 3600 * 1000 && t <= end;
    });
    const blocked = ['Maintenance', 'Inactive', 'Retired'].includes(v.status);
    const conflicts = [
      ...(blocked ? [{ resource: 'vehicle', message: `Vehicle ${v.status}` }] : []),
      ...clashes.map((b: any) => ({
        resource: 'vehicle',
        bookingId: String(b._id),
        bookingNumber: b.bookingNumber,
        status: b.status,
        scheduledAt: b.scheduledAt,
        trip: b.trip,
        message: `On ${b.bookingNumber} (${b.status}) at ${b.scheduledAt ? new Date(b.scheduledAt).toLocaleString() : 'unscheduled'}`,
      })),
    ];

    return {
      vehicle: {
        _id: String(v._id),
        registrationNumber: v.registrationNumber,
        status: v.status,
        currentKm: v.currentKm,
      },
      currentTrip: current
        ? {
            bookingId: String(current._id),
            bookingNumber: current.bookingNumber,
            status: current.status,
            scheduledAt: current.scheduledAt,
            trip: current.trip,
            driverId: current.driverId,
          }
        : null,
      upcoming: (active as any[]).map((b) => ({
        bookingId: String(b._id),
        bookingNumber: b.bookingNumber,
        status: b.status,
        scheduledAt: b.scheduledAt,
        trip: b.trip,
      })),
      availability: {
        at: target,
        available: conflicts.length === 0,
        conflicts,
      },
    };
  }

  async addMaintenance(user: AuthUser, id: string, entry: any) {
    const v: any = await this.vehicles.findById(id);
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
    assertResourceBranch(user, v.branchId);
    v.maintenance = [...(v.maintenance ?? []), { ...entry, date: new Date() }];
    if (entry.setMaintenanceStatus) v.status = 'Maintenance';
    await v.save();
    return v;
  }

  async listWorkOrders(user: AuthUser, vehicleId: string) {
    const v: any = await this.vehicles.findOne({ _id: vehicleId, companyId: user.companyId }).select('branchId').lean();
    if (!v) throw new NotFoundException('Vehicle not found');
    assertResourceBranch(user, v.branchId);
    return this.workOrders.find({ companyId: user.companyId, vehicleId }).sort({ createdAt: -1 }).lean();
  }

  private workOrderDate(value: any): Date | undefined {
    if (!value) return undefined;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? undefined : d;
  }

  private recalcMaintenancePlan(plan: any) {
    const n = (v: any) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
    plan.nextDueKm = n(plan.intervalKm) > 0 ? n(plan.lastServiceKm) + n(plan.intervalKm) : 0;
    plan.nextDueHours = n(plan.intervalHours) > 0 ? n(plan.lastServiceHours) + n(plan.intervalHours) : 0;
    plan.nextDueAt =
      n(plan.intervalDays) > 0 && plan.lastServiceAt
        ? new Date(new Date(plan.lastServiceAt).getTime() + n(plan.intervalDays) * 86400000)
        : undefined;
  }

  private async createWorkOrderBlock(user: AuthUser, v: any, dto: any) {
    const start = this.workOrderDate(dto?.downtimeStart) || this.workOrderDate(dto?.scheduledAt);
    if (!start) return null;
    const end =
      this.workOrderDate(dto?.downtimeEnd) ||
      new Date(start.getTime() + 4 * 3600 * 1000);
    if (end <= start) throw new BadRequestException('Downtime end must be after downtime start');
    const block = await this.blocks.create({
      companyId: user.companyId,
      branchId: v.branchId,
      vehicleId: String(v._id),
      startAt: start,
      endAt: end,
      type: 'maintenance',
      reason: String(dto?.title || 'Work order downtime').slice(0, 500),
      createdBy: user.sub,
    });
    await this.allocations.reserve({
      companyId: user.companyId,
      branchId: v.branchId,
      assetId: String(v._id),
      source: 'maintenance',
      sourceId: String(block._id),
      startAt: start,
      endAt: end,
      metadata: { type: 'maintenance', blockId: String(block._id), reason: block.reason },
    });
    return String(block._id);
  }

  private async removeWorkOrderBlock(user: AuthUser, blockId?: string) {
    if (!blockId) return;
    await this.blocks.deleteOne({ _id: blockId, companyId: user.companyId });
    await this.allocations.release('maintenance', String(blockId));
  }

  private async postWorkOrderExpense(user: AuthUser, order: any, vehicle: any) {
    if (!order?.cost || Number(order.cost) <= 0) return undefined;
    if (order.expenseId) return order.expenseId;
    const expenseRef = await this.counters.next(`expense:${user.companyId}`, 'EXP-', 6);
    const expense = await this.expenses.create({
      companyId: user.companyId,
      branchId: order.branchId || vehicle?.branchId,
      expenseRef,
      vehicleId: order.vehicleId,
      vehiclePlate: vehicle
        ? `${vehicle.registrationNumber ?? ''} ${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim()
        : undefined,
      title: `Work order — ${order.title}`,
      category: 'vehicle_servicing',
      amount: Math.max(0, Number(order.cost) || 0),
      paymentMode: 'cash',
      vendorName: order.vendor,
      invoiceRef: undefined,
      status: 'Approved',
      date: order.completedAt || new Date(),
      notes: order.notes,
      loggedByStaff: user.name || user.email,
      createdBy: user.sub,
    });
    return String(expense._id);
  }

  async createWorkOrder(user: AuthUser, vehicleId: string, dto: any) {
    const v: any = await this.vehicles.findOne({ _id: vehicleId, companyId: user.companyId });
    if (!v) throw new NotFoundException('Vehicle not found');
    assertResourceBranch(user, v.branchId);
    const blockId = await this.createWorkOrderBlock(user, v, dto);
    const order = await this.workOrders.create({
      companyId: user.companyId,
      branchId: v.branchId,
      vehicleId,
      type: ['service', 'repair', 'tyre', 'fuel', 'inspection', 'other'].includes(dto?.type) ? dto.type : 'service',
      title: String(dto?.title || 'Maintenance').slice(0, 200),
      description: dto?.description ? String(dto.description).slice(0, 2000) : undefined,
      status: 'Open',
      approvalStatus: dto?.requiresApproval === true || Number(dto?.cost || 0) > 10000 ? 'pending' : 'approved',
      odometer: dto?.odometer !== undefined ? Math.max(0, Number(dto.odometer) || 0) : undefined,
      engineHours: dto?.engineHours !== undefined ? Math.max(0, Number(dto.engineHours) || 0) : undefined,
      vendor: dto?.vendor ? String(dto.vendor) : undefined,
      cost: dto?.cost !== undefined ? Math.max(0, Number(dto.cost) || 0) : 0,
      scheduledAt: this.workOrderDate(dto?.scheduledAt),
      planId: dto?.planId ? String(dto.planId) : undefined,
      downtimeStart: this.workOrderDate(dto?.downtimeStart) || this.workOrderDate(dto?.scheduledAt),
      downtimeEnd: this.workOrderDate(dto?.downtimeEnd),
      blockId: blockId ?? undefined,
      parts: Array.isArray(dto?.parts) ? dto.parts : [],
      notes: dto?.notes ? String(dto.notes) : undefined,
      createdBy: user.sub,
    });
    if (v.status !== 'Maintenance') {
      v.status = 'Maintenance';
      await v.save();
    }
    await this.auditLog.write({
      companyId: user.companyId, actorId: user.sub, action: 'fleet.work_order.created',
      entity: 'maintenanceOrder', entityId: String(order._id),
      after: { vehicleId, title: order.title, type: order.type, blockId },
    });
    return order;
  }

  async updateWorkOrder(user: AuthUser, id: string, dto: any) {
    const order: any = await this.workOrders.findOne({ _id: id, companyId: user.companyId });
    if (!order) throw new NotFoundException('Work order not found');
    assertResourceBranch(user, order.branchId);
    const v: any = await this.vehicles.findOne({ _id: order.vehicleId, companyId: user.companyId });
    for (const key of ['type', 'title', 'description', 'vendor', 'notes', 'parts', 'status']) {
      if (dto?.[key] !== undefined) order[key] = dto[key];
    }
    if (dto?.cost !== undefined) order.cost = Math.max(0, Number(dto.cost) || 0);
    if (dto?.scheduledAt !== undefined) order.scheduledAt = this.workOrderDate(dto.scheduledAt);
    if (dto?.planId !== undefined) order.planId = dto.planId ? String(dto.planId) : undefined;
    if (dto?.odometer !== undefined) order.odometer = Math.max(0, Number(dto.odometer) || 0);
    if (dto?.engineHours !== undefined) order.engineHours = Math.max(0, Number(dto.engineHours) || 0);
    if (dto?.downtimeStart !== undefined) order.downtimeStart = this.workOrderDate(dto.downtimeStart);
    if (dto?.downtimeEnd !== undefined) order.downtimeEnd = this.workOrderDate(dto.downtimeEnd);
    const closing = ['Completed', 'Cancelled'].includes(order.status);
    if (closing) {
      await this.removeWorkOrderBlock(user, order.blockId);
      order.blockId = undefined;
    } else if (dto?.downtimeStart !== undefined || dto?.downtimeEnd !== undefined || dto?.scheduledAt !== undefined) {
      await this.removeWorkOrderBlock(user, order.blockId);
      order.blockId = undefined;
      order.blockId = (await this.createWorkOrderBlock(user, v, {
        title: order.title,
        scheduledAt: order.scheduledAt,
        downtimeStart: order.downtimeStart,
        downtimeEnd: order.downtimeEnd,
      })) ?? undefined;
    }
    await order.save();
    await this.auditLog.write({
      companyId: user.companyId, actorId: user.sub, action: 'fleet.work_order.updated',
      entity: 'maintenanceOrder', entityId: String(id),
      after: { title: order.title, status: order.status, cost: order.cost },
    });
    return order;
  }

  async approveWorkOrder(user: AuthUser, id: string, approve: boolean, reason?: string) {
    const order: any = await this.workOrders.findOne({ _id: id, companyId: user.companyId });
    if (!order) throw new NotFoundException('Work order not found');
    assertResourceBranch(user, order.branchId);
    if (order.status === 'Completed') throw new BadRequestException('Completed work order cannot be re-approved');
    order.approvalStatus = approve ? 'approved' : 'rejected';
    order.approvedBy = user.sub;
    order.approvedAt = new Date();
    order.rejectionReason = approve ? undefined : String(reason || 'Rejected').slice(0, 500);
    await order.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: order.branchId,
      actorId: user.sub,
      action: approve ? 'fleet.work_order.approved' : 'fleet.work_order.rejected',
      entity: 'maintenanceOrder',
      entityId: String(order._id),
      after: { approvalStatus: order.approvalStatus, reason: order.rejectionReason },
    });
    return order;
  }

  async completeWorkOrder(user: AuthUser, id: string, dto: any = {}) {
    const order: any = await this.workOrders.findOne({ _id: id, companyId: user.companyId });
    if (!order) throw new NotFoundException('Work order not found');
    assertResourceBranch(user, order.branchId);
    if (order.status === 'Completed') return order;
    if (order.approvalStatus === 'pending') {
      throw new BadRequestException('Work order requires approval before completion');
    }
    if (order.approvalStatus === 'rejected') {
      throw new BadRequestException(`Work order was rejected: ${order.rejectionReason || 'no reason'}`);
    }
    const v: any = await this.vehicles.findOne({ _id: order.vehicleId, companyId: user.companyId });
    order.status = 'Completed';
    order.completedAt = new Date();
    order.completedBy = user.sub;
    if (dto?.cost !== undefined) order.cost = Math.max(0, Number(dto.cost) || 0);
    if (dto?.odometer !== undefined) order.odometer = Math.max(0, Number(dto.odometer) || 0);
    if (dto?.engineHours !== undefined) order.engineHours = Math.max(0, Number(dto.engineHours) || 0);
    if (dto?.parts !== undefined && Array.isArray(dto.parts)) order.parts = dto.parts;
    if (dto?.notes) order.notes = String(dto.notes).slice(0, 2000);

    // Decrement stock for part lines. Validate every line first so a shortage
    // cannot leave a half-applied completion.
    const partLines = (order.parts || [])
      .map((line: any) => ({
        partId: line?.partId || line?._id,
        qty: Math.max(0, Number(line?.qty ?? line?.quantity ?? 0) || 0),
      }))
      .filter((line: any) => line.partId && line.qty > 0);
    for (const line of partLines) {
      const part: any = await this.parts.findOne({ _id: line.partId, companyId: user.companyId }).lean();
      if (!part) throw new BadRequestException(`Part ${line.partId} not found`);
      if (Number(part.stockQty || 0) < line.qty) {
        throw new BadRequestException(`Insufficient stock for part ${part.name || line.partId}`);
      }
    }
    for (const line of partLines) {
      await this.parts.updateOne(
        { _id: line.partId, companyId: user.companyId },
        { $inc: { stockQty: -line.qty } },
      );
    }

    await this.removeWorkOrderBlock(user, order.blockId);
    order.blockId = undefined;
    order.expenseId = await this.postWorkOrderExpense(user, order, v);
    await order.save();

    if (v && order.odometer > Number(v.currentKm || 0)) {
      v.currentKm = order.odometer;
    }
    if (v && order.engineHours > Number(v.engineHours || 0)) {
      v.engineHours = order.engineHours;
    }
    if (v) await v.save();

    if (order.planId) {
      const plan: any = await this.maintenancePlans.findOne({
        _id: order.planId,
        companyId: user.companyId,
      });
      if (plan) {
        plan.lastServiceKm = order.odometer ?? v?.currentKm ?? plan.lastServiceKm;
        plan.lastServiceHours = order.engineHours ?? v?.engineHours ?? plan.lastServiceHours;
        plan.lastServiceAt = order.completedAt;
        this.recalcMaintenancePlan(plan);
        await plan.save();
      }
    }

    const open = await this.workOrders.countDocuments({
      companyId: user.companyId,
      vehicleId: order.vehicleId,
      status: { $in: ['Open', 'In Progress'] },
    });
    if (open === 0) {
      const activeBlock = await this.blocks.exists({
        companyId: user.companyId,
        vehicleId: order.vehicleId,
        startAt: { $lte: new Date() },
        endAt: { $gte: new Date() },
      });
      if (!activeBlock) {
        // Derived from the allocation ledger: other holds may still apply.
        await this.allocations.refreshVehicleStatus(user.companyId, String(order.vehicleId));
      }
    }
    await this.auditLog.write({
      companyId: user.companyId, actorId: user.sub, action: 'fleet.work_order.completed',
      entity: 'maintenanceOrder', entityId: String(order._id),
      after: { vehicleId: order.vehicleId, cost: order.cost, expenseId: order.expenseId },
    });
    return order;
  }

  // ---- Project sites (equipment / crane deployment) ----
  async listProjectSites(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.active !== undefined) filter.active = String(q.active) !== 'false';
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.$or = [{ branchId: q.branchId }, { branchId: { $exists: false } }, { branchId: null }];
    } else if (!user.allBranches) {
      filter.$or = [
        { branchId: { $in: user.branchIds ?? [] } },
        { branchId: { $exists: false } },
        { branchId: null },
      ];
    }
    return this.projectSites.find(filter).sort({ name: 1 }).lean();
  }

  async createProjectSite(user: AuthUser, dto: any) {
    const name = String(dto?.name || '').trim();
    if (!name) throw new BadRequestException('Project site name is required');
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    const site = await this.projectSites.create({
      companyId: user.companyId,
      branchId,
      name,
      address: dto?.address ? String(dto.address).slice(0, 500) : undefined,
      contactName: dto?.contactName ? String(dto.contactName).slice(0, 120) : undefined,
      contactPhone: dto?.contactPhone ? String(dto.contactPhone).slice(0, 30) : undefined,
      active: dto?.active !== false,
      notes: dto?.notes ? String(dto.notes).slice(0, 1000) : undefined,
      createdBy: user.sub,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.projectSite.created',
      entity: 'projectSite',
      entityId: String(site._id),
      after: { name, branchId },
    });
    return site;
  }

  async updateProjectSite(user: AuthUser, id: string, dto: any) {
    const site: any = await this.projectSites.findOne({ _id: id, companyId: user.companyId });
    if (!site) throw new NotFoundException('Project site not found');
    assertResourceBranch(user, site.branchId);
    if (dto?.branchId && dto.branchId !== 'all') {
      assertBranchAccess(user, dto.branchId);
      site.branchId = String(dto.branchId);
    }
    if (dto?.name !== undefined) {
      const name = String(dto.name).trim();
      if (!name) throw new BadRequestException('Project site name is required');
      site.name = name;
    }
    if (dto?.address !== undefined) site.address = dto.address ? String(dto.address).slice(0, 500) : undefined;
    if (dto?.contactName !== undefined) site.contactName = dto.contactName ? String(dto.contactName).slice(0, 120) : undefined;
    if (dto?.contactPhone !== undefined) site.contactPhone = dto.contactPhone ? String(dto.contactPhone).slice(0, 30) : undefined;
    if (dto?.notes !== undefined) site.notes = dto.notes ? String(dto.notes).slice(0, 1000) : undefined;
    if (dto?.active !== undefined) site.active = Boolean(dto.active);
    await site.save();
    return site;
  }

  async deleteProjectSite(user: AuthUser, id: string) {
    const site: any = await this.projectSites.findOne({ _id: id, companyId: user.companyId });
    if (!site) throw new NotFoundException('Project site not found');
    assertResourceBranch(user, site.branchId);
    await site.deleteOne();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.projectSite.deleted',
      entity: 'projectSite',
      entityId: String(id),
      before: { name: site.name, branchId: site.branchId },
    });
    return { success: true };
  }

  // ---- Availability blocks ----
  async listBlocks(user: AuthUser, vehicleId: string) {
    const v: any = await this.vehicles.findOne({ _id: vehicleId, companyId: user.companyId }).select('branchId').lean();
    if (!v) throw new NotFoundException('Vehicle not found');
    assertResourceBranch(user, v.branchId);
    return this.blocks.find({ companyId: user.companyId, vehicleId }).sort({ startAt: 1 }).lean();
  }

  async createBlock(user: AuthUser, vehicleId: string, dto: any) {
    const v: any = await this.vehicles.findOne({ _id: vehicleId, companyId: user.companyId });
    if (!v) throw new NotFoundException('Vehicle not found');
    assertResourceBranch(user, v.branchId);
    const startAt = dto?.startAt ? new Date(dto.startAt) : null;
    const endAt = dto?.endAt ? new Date(dto.endAt) : null;
    if (!startAt || !endAt || isNaN(startAt.getTime()) || isNaN(endAt.getTime()) || endAt <= startAt) {
      throw new BadRequestException('A valid start and end time are required');
    }
    const block = await this.blocks.create({
      companyId: user.companyId,
      branchId: v.branchId,
      vehicleId,
      startAt,
      endAt,
      type: ['manual', 'maintenance', 'hold', 'breakdown'].includes(dto?.type) ? dto.type : 'manual',
      reason: dto?.reason ? String(dto.reason).slice(0, 500) : undefined,
      createdBy: user.sub,
    });
    await this.allocations.reserve({
      companyId: user.companyId,
      branchId: v.branchId,
      assetId: vehicleId,
      source: 'block',
      sourceId: String(block._id),
      startAt,
      endAt,
      metadata: { type: block.type, reason: block.reason, blockId: String(block._id) },
    });
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.vehicle.blocked',
      entity: 'vehicleBlock',
      entityId: String(block._id),
      after: { vehicleId, startAt, endAt, type: block.type, reason: block.reason },
    });
    return block;
  }

  async deleteBlock(user: AuthUser, id: string) {
    const block: any = await this.blocks.findOne({ _id: id, companyId: user.companyId });
    if (!block) throw new NotFoundException('Availability block not found');
    assertResourceBranch(user, block.branchId);
    await block.deleteOne();
    await this.allocations.release('block', String(id));
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.vehicle.unblocked',
      entity: 'vehicleBlock',
      entityId: String(id),
      after: { vehicleId: block.vehicleId, startAt: block.startAt, endAt: block.endAt },
    });
    return { success: true };
  }

  async addDocument(user: AuthUser, id: string, doc: any) {
    const v: any = await this.vehicles.findById(id);
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
    assertResourceBranch(user, v.branchId);
    await this.compliance.upsertDocument(user, {
      assetType: 'vehicle',
      assetId: id,
      docType: doc?.type || doc?.docType || 'other',
      number: doc?.number,
      issuer: doc?.issuer,
      validFrom: doc?.validFrom,
      validTo: doc?.expiry || doc?.validTo,
      fileRef: doc?.fileRef,
      notes: doc?.notes,
      status: doc?.status === 'pending' ? 'pending' : 'verified',
      metadata: { source: 'vehicle-detail' },
    });
    return this.getVehicle(user, id);
  }

  // ---- Drivers ----
  private assertDriverDates(dto: { dob?: string; licenseExpiry?: string }) {
    // Phase 5 harden: driver age >= 18, licence expiry must be in the future.
    if (dto.dob) {
      const d = new Date(dto.dob);
      if (isNaN(d.getTime())) throw new BadRequestException('Invalid date of birth');
      const eighteen = new Date();
      eighteen.setFullYear(eighteen.getFullYear() - 18);
      if (d > eighteen) throw new BadRequestException('Driver must be at least 18 years old');
    }
    if (dto.licenseExpiry) {
      const e = new Date(dto.licenseExpiry);
      if (isNaN(e.getTime())) throw new BadRequestException('Invalid license expiry');
      if (e <= new Date()) throw new BadRequestException('License expiry must be in the future');
    }
  }

  async createDriver(user: AuthUser, dto: CreateDriverDto) {
    await this.quotas.assertCanAdd(user.companyId, 'driver');
    this.assertDriverDates(dto);
    const tempPassword = `Driver@${Math.floor(1000 + Math.random() * 9000)}`;
    const driverUsername = `drv_${dto.phone.replace(/\D/g, '').slice(-10)}`;
    const email = (dto.email || `${dto.phone.replace(/\D/g, '').slice(-10)}@driver.local`).toLowerCase();
    const branchIds =
      dto.branchIds ??
      (dto.branchId
        ? [dto.branchId]
        : (!user.allBranches
            ? [user.branchIds?.[0]].filter((id): id is string => Boolean(id))
            : [await this.defaultBranchId(user.companyId)].filter((id): id is string => Boolean(id))));
    for (const id of branchIds) assertBranchAccess(user, id);
    const driverRole: any = await this.rolesService.ensureDriverRole(user.companyId);
    const passwordHash = await bcrypt.hash(tempPassword, 10);
    // Check the login collision *before* creating the driver so a failed
    // account creation never leaves an orphan driver row behind.
    const existingUser = await this.users.findOne({ companyId: user.companyId, email }).lean();
    if (existingUser) {
      throw new BadRequestException('A login already exists for this driver email');
    }
    const duplicateDriver = await this.drivers
      .findOne({
        companyId: user.companyId,
        status: { $ne: 'deleted' },
        $or: [{ email }, { phone: dto.phone }],
      })
      .select('_id name')
      .lean();
    if (duplicateDriver) {
      throw new BadRequestException(
        'A driver already exists with this email or phone number. Edit the existing driver instead.',
      );
    }
    const driver = await this.drivers.create({
      companyId: user.companyId,
      ...dto,
      email,
      branchIds,
      licenseExpiry: dto.licenseExpiry ? new Date(dto.licenseExpiry) : undefined,
      status: dto.status || 'Available',
      availability: dto.status ? dto.status === 'Available' : true,
      documentReviewStatus: 'pending',
      username: driverUsername,
    });

    // Every driver gets a real login account. Without this, the Driver portal
    // and /drivers/me existed in code but could never be used.
    const login: any = await this.users.create({
      companyId: user.companyId,
      name: dto.name,
      email,
      phone: dto.phone,
      passwordHash,
      status: 'active',
      branchIds,
      allBranches: false,
      activeBranchId: branchIds[0],
      role: 'DRIVER',
      roleIds: [String(driverRole._id)],
      driverId: String(driver._id),
      mustChangePassword: true,
      isTemporaryPassword: true,
    });
    await this.drivers.updateOne(
      { _id: driver._id, companyId: user.companyId },
      { $set: { userId: String(login._id) } },
    );
    (driver as any).userId = String(login._id);
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: driver.branchId,
      actorId: user.sub,
      action: 'driver.created',
      entity: 'driver',
      entityId: String(driver._id),
      after: { name: driver.name, email: driver.email, branchIds },
    });

    return {
      success: true,
      driver,
      credentials: {
        email,
        username: driverUsername,
        temporaryPassword: tempPassword,
        phone: dto.phone,
        loginUrl: `${String(process.env.WEB_URL || 'http://localhost:5173').replace(/\/+$/, '')}/login`,
      },
    };
  }

  private isDriverUser(user: AuthUser) {
    return Boolean((user as any).isDriver) || user.role === 'DRIVER';
  }

  private async driverForUser(user: AuthUser) {
    // Explicit links always win. Never infer a driver from a staff/admin phone
    // number or email because a customer or staff member can share them.
    if ((user as any).driverId) {
      const byId: any = await this.drivers
        .findOne({
          _id: (user as any).driverId,
          companyId: user.companyId,
          status: { $ne: 'deleted' },
        })
        .lean();
      if (byId) return byId;
    }
    if (user.sub) {
      const byUser: any = await this.drivers
        .findOne({
          companyId: user.companyId,
          userId: String(user.sub),
          status: { $ne: 'deleted' },
        })
        .lean();
      if (byUser) return byUser;
    }
    if (!this.isDriverUser(user)) return null;

    const conds: any[] = [];
    if (user.email) conds.push({ email: user.email.toLowerCase() });
    if (user.phone) conds.push({ phone: user.phone });
    if (!conds.length) return null;
    const driver: any = await this.drivers
      .findOne({
        companyId: user.companyId,
        status: { $ne: 'deleted' },
        userId: { $exists: false },
        $or: conds,
      })
      .lean();
    // Lazily heal legacy driver rows so the explicit link survives renames.
    if (driver && !driver.userId) {
      await Promise.all([
        this.drivers.updateOne(
          { _id: driver._id, companyId: user.companyId },
          { $set: { userId: String(user.sub) } },
        ),
        this.users.updateOne(
          { _id: user.sub, companyId: user.companyId, role: 'DRIVER' },
          { $set: { driverId: String(driver._id) } },
        ),
      ]).catch(() => null);
      driver.userId = String(user.sub);
    }
    return driver;
  }

  async listDrivers(user: AuthUser, q: any) {
    if (this.isDriverUser(user)) {
      const own: any = await this.driverForUser(user);
      return own ? [own] : [];
    }
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = q.status;
    if (q.available === 'true') filter.status = 'Available';
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.$or = [
        { branchId: q.branchId },
        { branchIds: q.branchId },
      ];
    } else {
      // Restricted staff never see other branches' drivers, even unfiltered.
      const or = branchFenceOr(user, ['branchId', 'branchIds']);
      if (or) filter.$or = or;
    }
    const drivers = await this.drivers.find(filter).sort({ createdAt: -1 }).limit(100).lean();
    return drivers.map((d: any) => this.sanitizeDriver(user, d));
  }

  async getDriverMe(user: AuthUser) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    return d;
  }

  async setMyDriverStatus(user: AuthUser, status: string) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    if (!['Available', 'Off Duty', 'Inactive', 'On Leave'].includes(status)) {
      throw new BadRequestException('Invalid duty status');
    }
    const doc: any = await this.drivers.findById(d._id);
    if (!doc) throw new NotFoundException('Driver record not found for current user');
    const wasAvailable = doc.status === 'Available' || doc.status === 'On Duty';
    if (status !== 'Available') {
      const activeTrips = await this.bookings.countDocuments({
        companyId: user.companyId,
        driverId: String(d._id),
        status: {
          $in: [
            'Driver Assigned',
            'Driver Accepted',
            'Driver Arrived',
            'Ride Started',
            'Ride In Progress',
          ],
        },
      });
      if (activeTrips > 0) {
        throw new BadRequestException(
          'Complete, hand over or ask dispatch to reassign the active trip before going off duty',
        );
      }
    }
    doc.status = status;
    doc.availability = status === 'Available';
    if (status === 'Available') {
      // A short break must not reset the fatigue clock. Only a genuine rest
      // period (8 hours by default) starts a new duty session.
      const started = doc.dutyStartedAt ? new Date(doc.dutyStartedAt).getTime() : null;
      const ended = doc.dutyEndedAt ? new Date(doc.dutyEndedAt).getTime() : null;
      const minRestMs = 8 * 60 * 60 * 1000;
      if (!Number.isFinite(started as number) || (ended && Date.now() - ended >= minRestMs)) {
        doc.dutyStartedAt = new Date();
      }
      doc.dutyEndedAt = undefined;
    } else if (wasAvailable && !doc.dutyEndedAt) {
      doc.dutyEndedAt = new Date();
    }
    await doc.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: doc.branchId,
      actorId: user.sub,
      action: 'driver.self_status.updated',
      entity: 'driver',
      entityId: String(doc._id),
      after: { status: doc.status, availability: doc.availability },
    });
    this.events.publish('driver.status_changed', user.companyId, {
      driverId: String(doc._id),
      name: doc.name,
      status: doc.status,
      availability: doc.availability,
      branchId: doc.branchId,
    });
    return doc;
  }

  private async syncDriverLogin(d: any, patch: any) {
    const set: any = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.email !== undefined) set.email = String(patch.email || '').trim().toLowerCase();
    if (patch.phone !== undefined) set.phone = patch.phone;
    const branchIds = Array.isArray(patch.branchIds)
      ? patch.branchIds.map(String).filter(Boolean)
      : patch.branchId
        ? [String(patch.branchId)]
        : null;
    if (branchIds) {
      set.branchIds = branchIds;
      set.activeBranchId = branchIds[0] || undefined;
      set.allBranches = false;
    }
    if (!Object.keys(set).length) return;

    let login: any = null;
    if (d.userId) {
      login = await this.users
        .findOneAndUpdate(
          { _id: d.userId, companyId: d.companyId, role: 'DRIVER' },
          { $set: set },
          { new: true },
        )
        .select('customerId')
        .lean();
    } else {
      const or: any[] = [];
      if (d.email) or.push({ email: String(d.email).toLowerCase() });
      if (d.phone) or.push({ phone: d.phone });
      if (!or.length) return;
      login = await this.users
        .findOneAndUpdate(
          { companyId: d.companyId, role: 'DRIVER', $or: or },
          { $set: set },
          { new: true },
        )
        .select('customerId')
        .lean();
    }

    // A driver login may also be linked to a customer record for personal
    // bookings. Keep that customer-facing identity in step with the driver
    // record so the tenant, driver and customer all see the same contact.
    if (login?.customerId) {
      const customerSet: any = {};
      if (set.name !== undefined) customerSet.name = set.name;
      if (set.email !== undefined) customerSet.email = set.email;
      if (set.phone !== undefined) customerSet.phone = set.phone;
      if (Object.keys(customerSet).length) {
        await this.customers
          .updateOne(
            { _id: login.customerId, companyId: d.companyId },
            { $set: customerSet },
          )
          .catch(() => null);
      }
    }
  }

  async updateDriverMe(user: AuthUser, dto: any) {
    const d: any = await this.drivers.findOne({
      companyId: user.companyId,
      _id: (await this.driverForUser(user))?._id,
    });
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const allowed = [
      'name', 'phone', 'email', 'address', 'emergencyContactName', 'emergencyContactPhone',
      'preferredShift', 'photo', 'licenseNumber', 'licenseType', 'licenseExpiry',
      'drivingExperienceYears', 'documents', 'licenseDocUrl', 'aadhaarDocUrl', 'pccDocUrl', 'badgeDocUrl',
    ];
    const safe: any = {};
    for (const key of allowed) if (dto[key] !== undefined) safe[key] = dto[key];
    if (safe.licenseExpiry) {
      this.assertDriverDates({ licenseExpiry: safe.licenseExpiry });
      safe.licenseExpiry = new Date(safe.licenseExpiry);
    }
    if (safe.email !== undefined) safe.email = String(safe.email || '').trim().toLowerCase();
    const documentFields = [
      'licenseNumber',
      'licenseType',
      'licenseExpiry',
      'drivingExperienceYears',
      'documents',
      'licenseDocUrl',
      'aadhaarDocUrl',
      'pccDocUrl',
      'badgeDocUrl',
    ];
    if (documentFields.some((key) => dto[key] !== undefined)) {
      safe.documentReviewStatus = 'pending';
      safe.documentReviewNote = undefined;
      safe.documentReviewedBy = undefined;
      safe.documentReviewedAt = undefined;
    }
    Object.assign(d, safe);
    await d.save();
    await this.syncDriverLogin(d, safe);
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: d.branchId,
      actorId: user.sub,
      action: 'driver.self_profile.updated',
      entity: 'driver',
      entityId: String(d._id),
      after: { fields: Object.keys(safe) },
    });
    return d;
  }

  async getDriverReadiness(user: AuthUser) {
    const driver: any = await this.driverForUser(user);
    if (!driver) throw new NotFoundException('Driver record not found for current user');
    const activeStatuses = [
      'Driver Assigned',
      'Driver Accepted',
      'Driver Arrived',
      'Ride Started',
      'Ride In Progress',
    ];
    const activeBooking: any = await this.bookings
      .findOne({
        companyId: user.companyId,
        driverId: String(driver._id),
        status: { $in: activeStatuses },
      })
      .select('bookingNumber status vehicleId scheduledAt trip')
      .lean();
    let vehicleId = activeBooking?.vehicleId ? String(activeBooking.vehicleId) : '';
    let assignmentSource = vehicleId ? 'active_trip' : '';
    if (!vehicleId && driver.assignedVehicleId) {
      vehicleId = String(driver.assignedVehicleId);
      assignmentSource = 'driver_default';
    }
    if (!vehicleId) {
      const recent: any = await this.bookings
        .findOne({
          companyId: user.companyId,
          driverId: String(driver._id),
          vehicleId: { $exists: true, $ne: null },
          status: { $nin: ['Cancelled', 'No Show', 'Refunded'] },
        })
        .sort({ scheduledAt: -1 })
        .select('vehicleId')
        .lean();
      if (recent?.vehicleId) {
        vehicleId = String(recent.vehicleId);
        assignmentSource = 'recent_assignment';
      }
    }
    const vehicle: any = vehicleId
      ? await this.vehicles
          .findOne({ _id: vehicleId, companyId: user.companyId })
          .select(
            'registrationNumber make model variant status currentKm fuelType transmission seats documents attrs compliance telematics',
          )
          .lean()
      : null;
    const now = Date.now();
    const documents = Array.isArray(vehicle?.documents)
      ? vehicle.documents.map((doc: any, index: number) => {
          const raw = doc.expiry || doc.expiresAt || doc.validTo;
          const time = raw ? new Date(raw).getTime() : NaN;
          const daysLeft = Number.isFinite(time) ? Math.ceil((time - now) / 86_400_000) : null;
          return {
            key: String(doc.type || doc.name || `document-${index + 1}`),
            label: String(doc.type || doc.name || `Document ${index + 1}`),
            expiry: Number.isFinite(time) ? new Date(time).toISOString() : null,
            daysLeft,
            status:
              daysLeft == null
                ? 'missing'
                : daysLeft < 0
                  ? 'expired'
                  : daysLeft <= 30
                    ? 'expiring'
                    : 'valid',
          };
        })
      : [];
    const compliance = Object.entries(vehicle?.compliance || {}).map(([key, value]) => {
      const time = value ? new Date(String(value)).getTime() : NaN;
      const daysLeft = Number.isFinite(time) ? Math.ceil((time - now) / 86_400_000) : null;
      return {
        key,
        label: key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
        expiry: Number.isFinite(time) ? new Date(time).toISOString() : null,
        daysLeft,
        status:
          daysLeft == null
            ? 'unknown'
            : daysLeft < 0
              ? 'expired'
              : daysLeft <= 30
                ? 'expiring'
                : 'valid',
      };
    });
    return {
      driver: {
        id: String(driver._id),
        name: driver.name,
        status: driver.status,
        preferredShift: driver.preferredShift || null,
        shiftStart: driver.shiftStart || null,
        shiftEnd: driver.shiftEnd || null,
        dutyStartedAt: driver.dutyStartedAt || null,
        dutyEndedAt: driver.dutyEndedAt || null,
      },
      roster: {
        preferredShift: driver.preferredShift || null,
        shiftStart: driver.shiftStart || null,
        shiftEnd: driver.shiftEnd || null,
        published: Boolean(driver.shiftStart || driver.shiftEnd || driver.preferredShift),
      },
      activeBooking: activeBooking
        ? {
            bookingNumber: activeBooking.bookingNumber,
            status: activeBooking.status,
            scheduledAt: activeBooking.scheduledAt,
            trip: activeBooking.trip,
          }
        : null,
      vehicle: vehicle
        ? {
            registrationNumber: vehicle.registrationNumber,
            name: [vehicle.make, vehicle.model, vehicle.variant].filter(Boolean).join(' ') || vehicle.registrationNumber,
            status: vehicle.status,
            currentKm: vehicle.currentKm ?? null,
            fuelType: vehicle.fuelType || null,
            transmission: vehicle.transmission || null,
            seats: vehicle.seats ?? null,
            documents,
            compliance,
            telematics: vehicle.telematics || null,
          }
        : null,
      assignmentSource: assignmentSource || 'none',
      message: vehicle
        ? assignmentSource === 'active_trip'
          ? 'Vehicle readiness is derived from your active trip.'
          : 'Vehicle readiness is derived from your current/default fleet assignment.'
        : 'No vehicle is currently assigned. Ask your fleet manager to allocate a vehicle.',
      generatedAt: new Date().toISOString(),
    };
  }

  async getDriverSafety(user: AuthUser) {    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const activeBooking: any = await this.bookings.findOne({
      companyId: user.companyId,
      driverId: String(d._id),
      status: { $in: ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'] },
    }).select('bookingNumber status vehicleId trip scheduledAt pickupHandover returnHandover assetClass').lean();
    const now = Date.now();
    const dutyStarted = d.dutyStartedAt ? new Date(d.dutyStartedAt).getTime() : null;
    const dutyEnded = d.dutyEndedAt ? new Date(d.dutyEndedAt).getTime() : null;
    const onDuty = d.status === 'Available' || d.status === 'On Duty';
    const elapsedMinutes = onDuty && dutyStarted ? Math.max(0, Math.floor((now - dutyStarted) / 60000)) : 0;
    const maxDutyHours = Number(d.maxDutyHours || 10);
    const remainingMinutes = Math.max(0, maxDutyHours * 60 - elapsedMinutes);
    const fatigue = elapsedMinutes >= maxDutyHours * 60 ? 'critical' : elapsedMinutes >= (maxDutyHours * 60) * 0.8 ? 'warning' : 'normal';
    const expiry = (value: any) => {
      if (!value) return { date: null, daysLeft: null, status: 'missing' };
      const time = new Date(value).getTime();
      if (!Number.isFinite(time)) return { date: null, daysLeft: null, status: 'missing' };
      const daysLeft = Math.ceil((time - now) / 86400000);
      return { date: new Date(time).toISOString(), daysLeft, status: daysLeft < 0 ? 'expired' : daysLeft <= 30 ? 'expiring' : 'valid' };
    };
    const documents = [
      { key: 'licenseExpiry', label: 'Driving licence', ...expiry(d.licenseExpiry) },
      { key: 'badgeExpiry', label: 'Driver badge', ...expiry(d.badgeExpiry) },
      { key: 'medicalExpiry', label: 'Medical fitness', ...expiry(d.medicalExpiry) },
      { key: 'policeVerificationExpiry', label: 'Police verification', ...expiry(d.policeVerificationExpiry) },
      ...(Array.isArray(d.documents) ? d.documents.map((doc: any, index: number) => ({
        key: `document:${index}`,
        label: doc.type || doc.name || `Document ${index + 1}`,
        ...expiry(doc.expiry || doc.expiresAt || doc.validTo),
      })) : []),
    ];
    const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
    const startOfMonth = new Date(startOfDay.getFullYear(), startOfDay.getMonth(), 1);
    const [allowances, recentIncidents, returnChecklist] = await Promise.all([
      this.allowances.find({ companyId: user.companyId, driverId: String(d._id), date: { $gte: startOfMonth } }).sort({ date: -1 }).limit(100).lean(),
      activeBooking?.vehicleId
        ? this.incidents.find({ companyId: user.companyId, vehicleId: String(activeBooking.vehicleId) }).sort({ reportedAt: -1 }).limit(5).lean()
        : [],
      activeBooking ? this.inspections.returnRequirementsForBooking(activeBooking) : [],
    ]);
    const todayAllowance = allowances
      .filter((row: any) => new Date(row.date).getTime() >= startOfDay.getTime())
      .reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0);
    const monthAllowance = allowances.reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0);
    const alerts: any[] = [];
    if (fatigue !== 'normal') alerts.push({ severity: fatigue, code: 'duty_fatigue', message: `Duty time ${Math.round(elapsedMinutes / 60 * 10) / 10}h of ${maxDutyHours}h` });
    for (const doc of documents) {
      if (doc.status === 'expired') alerts.push({ severity: 'critical', code: 'document_expired', message: `${doc.label} expired` });
      else if (doc.status === 'expiring') alerts.push({ severity: 'warning', code: 'document_expiring', message: `${doc.label} expires in ${doc.daysLeft} day(s)` });
      else if (doc.status === 'missing') alerts.push({ severity: 'warning', code: 'document_missing', message: `${doc.label} is not on file` });
    }
    return {
      driver: {
        id: String(d._id), name: d.name, phone: d.phone, email: d.email, status: d.status,
        shiftStart: d.shiftStart, shiftEnd: d.shiftEnd, rating: d.rating,
        dutyStartedAt: dutyStarted ? new Date(dutyStarted).toISOString() : null,
        dutyEndedAt: dutyEnded ? new Date(dutyEnded).toISOString() : null,
      },
      duty: {
        onDuty, elapsedMinutes, remainingMinutes, maxDutyHours,
        fatigue, dutyStartedAt: dutyStarted ? new Date(dutyStarted).toISOString() : null,
      },
      documents,
      alerts,
      allowance: { today: todayAllowance, month: monthAllowance, recent: allowances },
      activeBooking: activeBooking ? {
        id: String(activeBooking._id), bookingNumber: activeBooking.bookingNumber, status: activeBooking.status,
        vehicleId: activeBooking.vehicleId, trip: activeBooking.trip, scheduledAt: activeBooking.scheduledAt,
        pickupHandoverStatus: activeBooking.pickupHandover?.status || 'pending',
        returnHandoverStatus: activeBooking.returnHandover?.status || 'pending',
      } : null,
      recentIncidents,
      returnChecklist,
      generatedAt: new Date().toISOString(),
    };
  }

  private roundMoney(value: number) {
    return Math.round((Number(value) || 0) * 100) / 100;
  }

  private payrollRange(month?: string) {
    const raw = /^\d{4}-\d{2}$/.test(String(month || '')) ? String(month) : '';
    const base = raw ? new Date(`${raw}-01T00:00:00.000Z`) : new Date();
    const year = base.getUTCFullYear();
    const monthIndex = base.getUTCMonth();
    const from = new Date(Date.UTC(year, monthIndex, 1));
    const to = new Date(Date.UTC(year, monthIndex + 1, 1));
    return {
      month: `${year}-${String(monthIndex + 1).padStart(2, '0')}`,
      from,
      to,
    };
  }

  private async computeDriverPayroll(driver: any, month?: string) {
    const range = this.payrollRange(month);
    const [trips, allowances] = await Promise.all([
      this.bookings
        .find({
          companyId: driver.companyId,
          driverId: String(driver._id),
          status: 'Completed',
          completedAt: { $gte: range.from, $lt: range.to },
        })
        .select('bookingNumber completedAt estimatedHours pricingSnapshot')
        .lean(),
      this.allowances
        .find({
          companyId: driver.companyId,
          driverId: String(driver._id),
          date: { $gte: range.from, $lt: range.to },
          status: { $in: ['approved', 'paid'] },
        })
        .select('amount date status type')
        .lean(),
    ]);

    const tripHours = (trips as any[]).reduce(
      (sum, row) => sum + Math.max(0, Number(row.estimatedHours || 0)),
      0,
    );
    const allowanceTotal = (allowances as any[]).reduce(
      (sum, row) => sum + Math.max(0, Number(row.amount || 0)),
      0,
    );
    const baseSalary = Math.max(0, Number(driver.baseSalary || 0));
    const hourlyRate = Math.max(0, Number(driver.hourlyRate || 0));
    const tripPay = this.roundMoney(hourlyRate * tripHours);
    const existing: any = await this.payrolls
      .findOne({
        companyId: driver.companyId,
        driverId: String(driver._id),
        month: range.month,
      })
      .lean();
    const overtimeHours = Math.max(0, Number(existing?.overtimeHours || 0));
    const overtimeRate = Math.max(0, Number(existing?.overtimeRate || 0));
    const overtimePay = this.roundMoney(overtimeHours * overtimeRate);
    const bonus = Math.max(0, Number(existing?.bonus || 0));
    const deductions = Math.max(0, Number(existing?.deductions || 0));
    const netPay = this.roundMoney(
      baseSalary + tripPay + allowanceTotal + overtimePay + bonus - deductions,
    );

    return {
      month: range.month,
      trips: trips.length,
      tripHours: this.roundMoney(tripHours),
      baseSalary: this.roundMoney(baseSalary),
      hourlyRate: this.roundMoney(hourlyRate),
      tripPay,
      allowances: this.roundMoney(allowanceTotal),
      overtimeHours,
      overtimeRate,
      overtimePay,
      bonus,
      deductions,
      netPay,
      status: existing?.status || 'pending',
      payrollId: existing?._id ? String(existing._id) : null,
      reference: existing?.reference || null,
      paidAt: existing?.paidAt || null,
    };
  }

  async getDriverFeedback(user: AuthUser) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const rows: any[] = await this.reviews
      .find({
        companyId: user.companyId,
        driverId: String(d._id),
        status: 'published',
      })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    const bookingIds = [...new Set(rows.map((row) => String(row.bookingId)).filter(Boolean))];
    const bookings = bookingIds.length
      ? await this.bookings
          .find({ _id: { $in: bookingIds }, companyId: user.companyId })
          .select('bookingNumber')
          .lean()
      : [];
    const bookingMap = new Map((bookings as any[]).map((row) => [String(row._id), row.bookingNumber]));
    const average =
      rows.length > 0
        ? this.roundMoney(rows.reduce((sum, row) => sum + Number(row.rating || 0), 0) / rows.length)
        : null;
    return {
      rating: Number(d.rating || 0),
      reviewCount: rows.length,
      averageRecent: average,
      reviews: rows.map((row) => ({
        id: String(row._id),
        bookingId: String(row.bookingId),
        bookingNumber: bookingMap.get(String(row.bookingId)) || null,
        rating: Number(row.rating || 0),
        comment: row.comment || '',
        createdAt: row.createdAt,
      })),
      generatedAt: new Date().toISOString(),
    };
  }

  async getDriverContact(user: AuthUser, bookingId: string) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const booking: any = await this.bookings
      .findOne({
        _id: bookingId,
        companyId: user.companyId,
        driverId: String(d._id),
      })
      .select('bookingNumber customerId')
      .lean();
    if (!booking) throw new NotFoundException('Assigned booking not found');
    const customer: any = booking.customerId
      ? await this.customers
          .findOne({ _id: booking.customerId, companyId: user.companyId })
          .select('name phone')
          .lean()
      : null;
    const settings: any = await this.companySettings
      .findOne({ companyId: user.companyId })
      .select('contactPhone bookingRules')
      .lean();
    const relayPhone =
      settings?.bookingRules?.driverRelayPhone ||
      process.env.DRIVER_RELAY_PHONE ||
      settings?.contactPhone ||
      '';
    const maskingEnabled =
      settings?.bookingRules?.driverContactMasking === true ||
      String(process.env.DRIVER_CONTACT_MASKING || '').toLowerCase() === 'true';
    const masked = Boolean(maskingEnabled && relayPhone);
    const phone = masked ? String(relayPhone) : String(customer?.phone || '');
    return {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      customerName: customer?.name || 'Customer',
      mode: masked ? 'relay' : 'direct',
      phone,
      whatsapp: phone,
      note: masked
        ? 'Contact is routed through the operations relay. Share the booking number and ask for the customer.'
        : 'Direct customer contact is enabled for this tenant.',
      supportPhone: settings?.contactPhone || null,
    };
  }

  async getDriverSwapOptions(user: AuthUser) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    return this.drivers
      .find({
        companyId: user.companyId,
        _id: { $ne: d._id },
        status: { $nin: ['deleted', 'Inactive', 'On Leave'] },
        ...(d.branchId ? { $or: [{ branchId: d.branchId }, { branchIds: d.branchId }] } : {}),
      })
      .select('name preferredShift shiftStart shiftEnd')
      .limit(50)
      .lean();
  }

  async getMyRoster(user: AuthUser, from?: string) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const base = from && /^\d{4}-\d{2}-\d{2}$/.test(from)
      ? new Date(`${from}T00:00:00.000Z`)
      : new Date();
    const start = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));
    const end = new Date(start.getTime() + 7 * 24 * 3600 * 1000);
    const [leaves, overrides] = await Promise.all([
      this.shiftRequests
        .find({
          companyId: user.companyId,
          driverId: String(d._id),
          type: 'leave',
          status: 'approved',
          fromDate: { $lt: end },
          toDate: { $gte: start },
        })
        .lean(),
      this.rosterOverrides
        .find({
          companyId: user.companyId,
          driverId: String(d._id),
          date: { $gte: start, $lt: end },
        })
        .lean(),
    ]);
    const days = Array.from({ length: 7 }).map((_, index) => {
      const day = new Date(start.getTime() + index * 24 * 3600 * 1000);
      const dayEnd = new Date(day.getTime() + 24 * 3600 * 1000);
      const leave = (leaves as any[]).find(
        (row) => new Date(row.fromDate) < dayEnd && new Date(row.toDate) >= day,
      );
      const override: any = (overrides as any[]).find(
        (row) => new Date(row.date).getTime() === day.getTime(),
      );
      const shiftStart = override ? override.shiftStart || null : d.shiftStart || null;
      const shiftEnd = override ? override.shiftEnd || null : d.shiftEnd || null;
      return {
        date: day.toISOString().slice(0, 10),
        day: day.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' }),
        shiftStart,
        shiftEnd,
        preferredShift: override?.preferredShift || d.preferredShift || null,
        status: leave ? 'on_leave' : shiftStart || shiftEnd ? 'scheduled' : 'flexible',
        leaveRequestId: leave?._id ? String(leave._id) : null,
        source: override ? 'swap' : 'published',
      };
    });
    return {
      driverId: String(d._id),
      name: d.name,
      from: days[0]?.date,
      to: days[days.length - 1]?.date,
      days,
      generatedAt: new Date().toISOString(),
    };
  }

  async listMyShiftRequests(user: AuthUser) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    return this.shiftRequests
      .find({ companyId: user.companyId, driverId: String(d._id) })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
  }

  async createMyShiftRequest(user: AuthUser, dto: any) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const type = String(dto?.type || '');
    if (!['leave', 'swap'].includes(type)) throw new BadRequestException('Request type must be leave or swap');
    const fromDate = new Date(String(dto?.fromDate || ''));
    const toDate = new Date(String(dto?.toDate || dto?.fromDate || ''));
    if (!Number.isFinite(fromDate.getTime()) || !Number.isFinite(toDate.getTime())) {
      throw new BadRequestException('Valid from and to dates are required');
    }
    if (toDate < fromDate) throw new BadRequestException('To date cannot be before from date');
    const reason = String(dto?.reason || '').trim();
    if (reason.length < 5) throw new BadRequestException('A short reason is required');
    let targetDriverId: string | undefined;
    if (type === 'swap') {
      targetDriverId = String(dto?.targetDriverId || '');
      if (!targetDriverId || targetDriverId === String(d._id)) {
        throw new BadRequestException('Choose another driver for a shift swap');
      }
      const target = await this.drivers
        .findOne({ _id: targetDriverId, companyId: user.companyId, status: { $ne: 'deleted' } })
        .select('_id')
        .lean();
      if (!target) throw new NotFoundException('Swap driver not found');
    }
    const request = await this.shiftRequests.create({
      companyId: user.companyId,
      branchId: d.branchId,
      driverId: String(d._id),
      type,
      fromDate,
      toDate,
      targetDriverId,
      reason: reason.slice(0, 1000),
      status: 'pending',
    });
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: d.branchId,
      actorId: user.sub,
      action: `driver.shift_request.${type}`,
      entity: 'driverShiftRequest',
      entityId: String(request._id),
      after: { fromDate, toDate, targetDriverId, reason: reason.slice(0, 200) },
    });
    return request;
  }

  async listShiftRequests(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = String(q.status);
    if (q.driverId) filter.driverId = String(q.driverId);
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const rows: any[] = await this.shiftRequests
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    const driverIds = [...new Set(rows.flatMap((row) => [row.driverId, row.targetDriverId]).filter(Boolean).map(String))];
    const drivers = driverIds.length
      ? await this.drivers
          .find({ _id: { $in: driverIds }, companyId: user.companyId })
          .select('name phone')
          .lean()
      : [];
    const map = new Map((drivers as any[]).map((driver) => [String(driver._id), driver]));
    return {
      success: true,
      data: rows.map((row) => ({
        ...row,
        driver: map.get(String(row.driverId)) || null,
        targetDriver: row.targetDriverId ? map.get(String(row.targetDriverId)) || null : null,
      })),
    };
  }

  async updateShiftRequest(user: AuthUser, id: string, dto: any = {}) {
    const row: any = await this.shiftRequests.findOne({ _id: id, companyId: user.companyId });
    if (!row) throw new NotFoundException('Shift request not found');
    if (row.branchId) assertBranchAccess(user, row.branchId);
    const status = String(dto?.status || '');
    if (!['approved', 'rejected', 'cancelled'].includes(status)) {
      throw new BadRequestException('Status must be approved, rejected or cancelled');
    }
    row.status = status;
    row.adminNote = dto?.adminNote ? String(dto.adminNote).slice(0, 1000) : row.adminNote;
    row.reviewedBy = user.sub;
    row.reviewedAt = new Date();
    await row.save();

    if (row.type === 'swap') {
      if (status === 'approved') {
        const [sourceDriver, targetDriver]: any[] = await Promise.all([
          this.drivers.findById(row.driverId).lean(),
          row.targetDriverId ? this.drivers.findById(row.targetDriverId).lean() : null,
        ]);
        if (sourceDriver && targetDriver) {
          const cursor = new Date(row.fromDate);
          const last = new Date(row.toDate);
          while (cursor <= last) {
            const date = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate()));
            await Promise.all([
              this.rosterOverrides.findOneAndUpdate(
                { companyId: user.companyId, driverId: String(sourceDriver._id), date },
                {
                  $set: {
                    branchId: sourceDriver.branchId,
                    shiftStart: targetDriver.shiftStart || null,
                    shiftEnd: targetDriver.shiftEnd || null,
                    preferredShift: targetDriver.preferredShift || null,
                    source: 'swap',
                    requestId: String(row._id),
                  },
                },
                { upsert: true },
              ),
              this.rosterOverrides.findOneAndUpdate(
                { companyId: user.companyId, driverId: String(targetDriver._id), date },
                {
                  $set: {
                    branchId: targetDriver.branchId,
                    shiftStart: sourceDriver.shiftStart || null,
                    shiftEnd: sourceDriver.shiftEnd || null,
                    preferredShift: sourceDriver.preferredShift || null,
                    source: 'swap',
                    requestId: String(row._id),
                  },
                },
                { upsert: true },
              ),
            ]);
            cursor.setUTCDate(cursor.getUTCDate() + 1);
          }
        }
      } else {
        await this.rosterOverrides.deleteMany({
          companyId: user.companyId,
          requestId: String(row._id),
        });
      }
    }
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'driver.shift_request.reviewed',
      entity: 'driverShiftRequest',
      entityId: String(row._id),
      after: { status: row.status, adminNote: row.adminNote },
    });
    return row;
  }

  async getDriverBookingMessages(user: AuthUser, bookingId: string) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    if (!Types.ObjectId.isValid(bookingId)) throw new NotFoundException('Booking not found');
    const booking: any = await this.bookings
      .findOne({
        _id: bookingId,
        companyId: user.companyId,
        driverId: String(d._id),
      })
      .select('bookingNumber customerId')
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const customer: any = booking.customerId
      ? await this.customers
          .findOne({ _id: booking.customerId, companyId: user.companyId })
          .select('name phone')
          .lean()
      : null;
    const messages: any[] = await this.bookingMessages
      .find({ companyId: user.companyId, bookingId: String(bookingId) })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();
    await this.bookingMessages.updateMany(
      {
        companyId: user.companyId,
        bookingId: String(bookingId),
        senderRole: 'customer',
        readByDriverAt: { $exists: false },
      },
      { $set: { readByDriverAt: new Date() } },
    );
    const digits = String(customer?.phone || '').replace(/\D/g, '');
    return {
      bookingId: String(bookingId),
      bookingNumber: booking.bookingNumber,
      customer: customer
        ? { name: customer.name, phoneMasked: digits.length >= 4 ? `••••${digits.slice(-4)}` : '' }
        : null,
      messages: (messages as any[]).map((row) => ({
        id: String(row._id),
        senderRole: row.senderRole,
        senderName: row.senderName || (row.senderRole === 'customer' ? customer?.name : 'You'),
        message: row.message,
        createdAt: row.createdAt,
        read: Boolean(row.readByDriverAt),
      })),
    };
  }

  async sendDriverBookingMessage(user: AuthUser, bookingId: string, rawMessage: string) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    if (!Types.ObjectId.isValid(bookingId)) throw new NotFoundException('Booking not found');
    const booking: any = await this.bookings
      .findOne({
        _id: bookingId,
        companyId: user.companyId,
        driverId: String(d._id),
      })
      .select('bookingNumber customerId')
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const message = String(rawMessage || '').trim();
    if (!message || message.length > 2000) {
      throw new BadRequestException('Message must be between 1 and 2000 characters');
    }
    const row = await this.bookingMessages.create({
      companyId: user.companyId,
      bookingId: String(bookingId),
      senderRole: 'driver',
      senderId: String(d._id),
      senderName: d.name,
      message,
      readByDriverAt: new Date(),
    });
    this.events.publish('booking.message', user.companyId, {
      bookingId: String(bookingId),
      messageId: String(row._id),
      senderRole: 'driver',
      senderName: d.name,
      message,
    });
    return { success: true, message: row };
  }

  async disputeDriverReview(user: AuthUser, reviewId: string, reason: string) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const text = String(reason || '').trim();
    if (text.length < 5) throw new BadRequestException('A short dispute reason is required');
    if (!Types.ObjectId.isValid(reviewId)) throw new NotFoundException('Review not found');
    const review: any = await this.reviews.findOne({
      _id: reviewId,
      companyId: user.companyId,
      driverId: String(d._id),
    });
    if (!review) throw new NotFoundException('Review not found');
    review.driverDispute = { status: 'open', reason: text.slice(0, 1000), raisedAt: new Date() };
    await review.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'driver.review.disputed',
      entity: 'customerReview',
      entityId: String(review._id),
      after: { reason: text.slice(0, 200) },
    });
    return { success: true, review };
  }

  async getDriverTimeline(user: AuthUser, id: string) {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Driver not found');
    const d: any = await this.drivers.findById(id).lean();
    if (!d) throw new NotFoundException('Driver not found');
    assertSameCompany(user, d.companyId);
    this.assertDriverBranch(user, d);
    const driverId = String(d._id);
    const [bookings, rides, allowances, incidents, reviews, audits] = await Promise.all([
      this.bookings
        .find({ companyId: user.companyId, driverId })
        .sort({ scheduledAt: -1 })
        .limit(50)
        .select('bookingNumber status scheduledAt completedAt cancelledAt trip')
        .lean(),
      this.rides
        .find({ companyId: user.companyId, driverId })
        .sort({ createdAt: -1 })
        .limit(50)
        .select('rideNumber bookingId status createdAt startedAt endedAt')
        .lean(),
      this.allowances
        .find({ companyId: user.companyId, driverId })
        .sort({ date: -1 })
        .limit(50)
        .lean(),
      this.incidents
        .find({ companyId: user.companyId, driverId })
        .sort({ reportedAt: -1 })
        .limit(50)
        .select('ticketNumber type severity status reportedAt description')
        .lean(),
      this.reviews
        .find({ companyId: user.companyId, driverId })
        .sort({ createdAt: -1 })
        .limit(50)
        .select('bookingId rating comment createdAt driverDispute')
        .lean(),
      this.conn.db
        .collection('auditlogs')
        .find({ companyId: user.companyId, entityId: driverId })
        .sort({ at: -1 })
        .limit(50)
        .toArray(),
    ]);
    const events: any[] = [
      ...bookings.map((row: any) => ({
        kind: 'booking',
        at: row.completedAt || row.cancelledAt || row.scheduledAt,
        title: `Booking ${row.bookingNumber}`,
        detail: row.trip?.pickupAddress || row.trip?.pickup || '',
        status: row.status,
        refId: String(row._id),
      })),
      ...rides.map((row: any) => ({
        kind: 'ride',
        at: row.endedAt || row.startedAt || row.createdAt,
        title: `Ride ${row.rideNumber}`,
        detail: row.bookingId ? `Booking ${row.bookingId}` : '',
        status: row.status,
        refId: String(row._id),
      })),
      ...allowances.map((row: any) => ({
        kind: 'allowance',
        at: row.date,
        title: `${row.type || 'Allowance'} claim`,
        detail: row.notes || '',
        status: row.status,
        amount: Number(row.amount || 0),
        refId: String(row._id),
      })),
      ...incidents.map((row: any) => ({
        kind: 'incident',
        at: row.reportedAt,
        title: `${row.ticketNumber} · ${row.type}`,
        detail: row.description || '',
        status: row.status,
        severity: row.severity,
        refId: String(row._id),
      })),
      ...reviews.map((row: any) => ({
        kind: 'review',
        at: row.createdAt,
        title: `Customer review ${row.rating}/5`,
        detail: row.comment || '',
        status: row.driverDispute?.status || 'published',
        refId: String(row._id),
      })),
      ...audits.map((row: any) => ({
        kind: 'audit',
        at: row.at || row.createdAt,
        title: String(row.action || 'Driver change').replace(/\./g, ' '),
        detail: row.searchText || '',
        status: 'recorded',
        refId: String(row._id),
      })),
    ]
      .filter((event) => event.at)
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
      .slice(0, 100);
    return { driverId, name: d.name, events, generatedAt: new Date().toISOString() };
  }

  async getDriverAnalytics(user: AuthUser) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const since = new Date(Date.now() - 90 * 24 * 3600 * 1000);
    const rides: any[] = await this.rides
      .find({
        companyId: user.companyId,
        driverId: String(d._id),
        createdAt: { $gte: since },
      })
      .select('status scheduledPickup startedAt endedAt')
      .lean();
    const assigned = rides.length;
    const accepted = rides.filter((ride) =>
      ['Accepted', 'Arrived', 'Started', 'Completed'].includes(String(ride.status)),
    ).length;
    const completed = rides.filter((ride) => String(ride.status) === 'Completed').length;
    const started = rides.filter((ride) => ride.startedAt);
    const onTime = started.filter((ride) => {
      if (!ride.scheduledPickup) return false;
      return (
        new Date(ride.startedAt).getTime() <=
        new Date(ride.scheduledPickup).getTime() + 15 * 60_000
      );
    }).length;
    return {
      windowDays: 90,
      assigned,
      accepted,
      completed,
      acceptanceRate: assigned ? Math.round((accepted / assigned) * 1000) / 10 : 0,
      onTimeRate: started.length ? Math.round((onTime / started.length) * 1000) / 10 : 0,
      completionRate: assigned ? Math.round((completed / assigned) * 1000) / 10 : 0,
      generatedAt: new Date().toISOString(),
    };
  }

  async driverEarnings(user: AuthUser) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const now = new Date();
    const dayStart = new Date(now);
    dayStart.setHours(0, 0, 0, 0);
    const weekStart = new Date(dayStart.getTime() - 6 * 86_400_000);
    const current = await this.computeDriverPayroll(d);

    const [allowances, trips] = await Promise.all([
      this.allowances
        .find({
          companyId: user.companyId,
          driverId: String(d._id),
          date: { $gte: weekStart },
          status: { $in: ['approved', 'paid'] },
        })
        .select('amount date status')
        .lean(),
      this.bookings
        .find({
          companyId: user.companyId,
          driverId: String(d._id),
          status: 'Completed',
          completedAt: { $gte: weekStart },
        })
        .select('bookingNumber completedAt estimatedHours pricingSnapshot')
        .lean(),
    ]);
    const sum = (from: Date) =>
      (allowances as any[])
        .filter((row) => new Date(row.date).getTime() >= from.getTime())
        .reduce((total, row) => total + Number(row.amount || 0), 0);
    const tripsSince = (from: Date) =>
      (trips as any[]).filter((row) => row.completedAt && new Date(row.completedAt).getTime() >= from.getTime());
    const payForTrips = (rows: any[]) =>
      this.roundMoney(
        rows.reduce(
          (sum, row) => sum + Math.max(0, Number(row.estimatedHours || 0)),
          0,
        ) * Number(d.hourlyRate || 0),
      );

    return {
      driverId: String(d._id),
      name: d.name,
      rating: Number(d.rating || 0),
      baseSalary: Number(d.baseSalary || 0),
      hourlyRate: Number(d.hourlyRate || 0),
      payoutStatus: current.status,
      current,
      today: {
        allowances: sum(dayStart),
        trips: tripsSince(dayStart).length,
        tripPay: payForTrips(tripsSince(dayStart)),
      },
      week: {
        allowances: sum(weekStart),
        trips: tripsSince(weekStart).length,
        tripPay: payForTrips(tripsSince(weekStart)),
      },
      month: {
        allowances: current.allowances,
        trips: current.trips,
        tripPay: current.tripPay,
        netPay: current.netPay,
      },
      recentTrips: tripsSince(weekStart)
        .sort(
          (a: any, b: any) =>
            new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime(),
        )
        .slice(0, 10)
        .map((row: any) => ({
          bookingNumber: row.bookingNumber,
          completedAt: row.completedAt,
          tripHours: Number(row.estimatedHours || 0),
          tripPay: this.roundMoney(Number(row.estimatedHours || 0) * Number(d.hourlyRate || 0)),
        })),
      generatedAt: new Date().toISOString(),
    };
  }

  async getMyDriverPayroll(user: AuthUser) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const current = await this.computeDriverPayroll(d);
    const history = await this.payrolls
      .find({ companyId: user.companyId, driverId: String(d._id) })
      .sort({ month: -1 })
      .limit(24)
      .lean();
    return {
      current,
      history,
      driver: {
        id: String(d._id),
        name: d.name,
        baseSalary: Number(d.baseSalary || 0),
        hourlyRate: Number(d.hourlyRate || 0),
        bankAccountNumber: d.bankAccountNumber ? `••••${String(d.bankAccountNumber).slice(-4)}` : null,
        ifscCode: d.ifscCode || null,
      },
      generatedAt: new Date().toISOString(),
    };
  }

  async listDriverPayrolls(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.month) filter.month = String(q.month);
    if (q.driverId) filter.driverId = String(q.driverId);
    if (q.status) filter.status = String(q.status);
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const rows = await this.payrolls.find(filter).sort({ month: -1, createdAt: -1 }).limit(500).lean();
    const driverIds = [...new Set(rows.map((row: any) => String(row.driverId)).filter(Boolean))];
    const drivers = driverIds.length
      ? await this.drivers
          .find({ _id: { $in: driverIds }, companyId: user.companyId })
          .select('name phone email')
          .lean()
      : [];
    const driverMap = new Map((drivers as any[]).map((driver) => [String(driver._id), driver]));
    return {
      success: true,
      data: rows.map((row: any) => ({
        ...row,
        driver: driverMap.get(String(row.driverId)) || null,
      })),
    };
  }

  async generateDriverPayroll(user: AuthUser, dto: { month?: string; driverId?: string } = {}) {
    const range = this.payrollRange(dto.month);
    const drivers: any[] = dto.driverId
      ? await this.drivers
          .find({
            _id: dto.driverId,
            companyId: user.companyId,
            status: { $ne: 'deleted' },
          })
          .lean()
      : await this.drivers
          .find({ companyId: user.companyId, status: { $ne: 'deleted' } })
          .lean();
    if (dto.driverId && !drivers.length) throw new NotFoundException('Driver not found');

    let generated = 0;
    let skipped = 0;
    for (const driver of drivers) {
      if (driver.branchId) assertBranchAccess(user, driver.branchId);
      const existing: any = await this.payrolls
        .findOne({
          companyId: user.companyId,
          driverId: String(driver._id),
          month: range.month,
        })
        .lean();
      if (existing && ['approved', 'paid', 'cancelled'].includes(String(existing.status))) {
        skipped += 1;
        continue;
      }
      const computed = await this.computeDriverPayroll(driver, range.month);
      await this.payrolls.findOneAndUpdate(
        { companyId: user.companyId, driverId: String(driver._id), month: range.month },
        {
          $set: {
            branchId: driver.branchId,
            baseSalary: computed.baseSalary,
            hourlyRate: computed.hourlyRate,
            tripHours: computed.tripHours,
            tripPay: computed.tripPay,
            allowances: computed.allowances,
            netPay: this.roundMoney(
              computed.baseSalary +
                computed.tripPay +
                computed.allowances +
                computed.overtimePay +
                computed.bonus -
                computed.deductions,
            ),
            status: 'pending',
            generatedBy: user.sub,
          },
          $setOnInsert: {
            companyId: user.companyId,
            driverId: String(driver._id),
            month: range.month,
            overtimeHours: 0,
            overtimeRate: 0,
            overtimePay: 0,
            bonus: 0,
            deductions: 0,
          },
        },
        { upsert: true, new: true },
      );
      generated += 1;
    }
    return { success: true, month: range.month, generated, skipped };
  }

  async payoutDriverPayroll(user: AuthUser, id: string) {
    const row: any = await this.payrolls.findOne({ _id: id, companyId: user.companyId });
    if (!row) throw new NotFoundException('Driver payroll not found');
    if (row.branchId) assertBranchAccess(user, row.branchId);
    if (row.payoutStatus === 'paid' || row.status === 'paid') {
      return { success: true, alreadyPaid: true, payroll: row };
    }
    if (!['approved'].includes(String(row.status))) {
      throw new BadRequestException('Approve the payroll before sending a payout');
    }
    if (Number(row.netPay) <= 0) {
      throw new BadRequestException('Payroll has no payable amount');
    }
    row.payoutStatus = 'processing';
    row.payoutInitiatedAt = new Date();
    row.payoutError = undefined;
    await row.save();
    try {
      const result = await this.payrollPayout.initiate({
        companyId: user.companyId,
        payrollId: String(row._id),
        driverId: String(row.driverId),
        amount: Number(row.netPay),
        month: row.month,
        reference: row.reference,
      });
      row.payoutProvider = result.provider;
      row.payoutReference = result.reference;
      row.payoutStatus = result.status;
      if (result.status === 'paid') {
        row.payoutCompletedAt = new Date();
        row.status = 'paid';
        row.paidAt = new Date();
        row.paidBy = user.sub;
        row.reference = result.reference;
      }
      await row.save();
      await this.auditLog.write({
        companyId: user.companyId,
        branchId: row.branchId,
        actorId: user.sub,
        action: 'driver.payroll.payout_initiated',
        entity: 'driverPayroll',
        entityId: String(row._id),
        after: { status: row.payoutStatus, provider: result.provider, reference: result.reference },
      });
      return { success: true, payroll: row, payout: result };
    } catch (err: any) {
      row.payoutStatus = 'failed';
      row.payoutError = String(err?.message || err).slice(0, 500);
      await row.save();
      throw err;
    }
  }

  async updateDriverPayroll(user: AuthUser, id: string, dto: any = {}) {
    const row: any = await this.payrolls.findOne({ _id: id, companyId: user.companyId });
    if (!row) throw new NotFoundException('Driver payroll not found');
    if (row.branchId) assertBranchAccess(user, row.branchId);
    const allowed = ['overtimeHours', 'overtimeRate', 'bonus', 'deductions', 'status', 'reference', 'notes'];
    for (const key of allowed) {
      if (dto[key] !== undefined) {
        if (['overtimeHours', 'overtimeRate', 'bonus', 'deductions'].includes(key)) {
          const amount = Number(dto[key]);
          if (!Number.isFinite(amount) || amount < 0) throw new BadRequestException(`${key} must be positive`);
          row[key] = amount;
        } else if (key === 'status') {
          const status = String(dto[key]);
          if (!['draft', 'pending', 'approved', 'paid', 'cancelled'].includes(status)) {
            throw new BadRequestException('Invalid payroll status');
          }
          row.status = status;
          if (status === 'approved') {
            row.approvedAt = new Date();
            row.approvedBy = user.sub;
          }
          if (status === 'paid') {
            row.paidAt = new Date();
            row.paidBy = user.sub;
          }
        } else {
          row[key] = dto[key] ? String(dto[key]).slice(0, 1000) : undefined;
        }
      }
    }
    row.overtimePay = this.roundMoney(Number(row.overtimeHours || 0) * Number(row.overtimeRate || 0));
    row.netPay = this.roundMoney(
      Number(row.baseSalary || 0) +
        Number(row.tripPay || 0) +
        Number(row.allowances || 0) +
        Number(row.overtimePay || 0) +
        Number(row.bonus || 0) -
        Number(row.deductions || 0),
    );
    await row.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: row.branchId,
      actorId: user.sub,
      action: 'driver.payroll.updated',
      entity: 'driverPayroll',
      entityId: String(row._id),
      after: {
        status: row.status,
        netPay: row.netPay,
        reference: row.reference,
      },
    });
    return row;
  }

  async driverSos(
    user: AuthUser,
    dto: { type?: string; notes?: string; location?: string; vehicleId?: string },
  ) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const booking: any = await this.bookings
      .findOne({
        companyId: user.companyId,
        driverId: String(d._id),
        status: {
          $in: ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'],
        },
      })
      .select('_id bookingNumber vehicleId customerId branchId')
      .lean();
    // SOS must work even between trips or when no vehicle is assigned. The
    // control room can resolve the vehicle from current allocation if needed.
    const vehicleId = booking?.vehicleId || dto.vehicleId || undefined;
    const ticketNumber = await this.counters.next(`incident:${user.companyId}`, 'INC-', 6);
    const type = ['breakdown', 'accident', 'tyre', 'electrical', 'other'].includes(String(dto.type))
      ? String(dto.type)
      : 'other';
    const incident: any = await this.incidents.create({
      companyId: user.companyId,
      branchId: booking?.branchId || d.branchId,
      vehicleId,
      driverId: String(d._id),
      bookingId: booking?._id ? String(booking._id) : undefined,
      ticketNumber,
      reportedAt: new Date(),
      type,
      severity: 'critical',
      status: 'Open',
      description: `Driver SOS${dto.notes ? `: ${String(dto.notes).slice(0, 500)}` : ''}`,
      location: dto.location ? String(dto.location).slice(0, 300) : undefined,
      slaMinutes: 15,
      slaDueAt: new Date(Date.now() + 15 * 60_000),
      createdBy: user.sub,
    });
    this.events.publish('driver.sos', user.companyId, {
      incidentId: String(incident._id),
      ticketNumber,
      bookingId: booking?._id ? String(booking._id) : undefined,
      bookingNumber: booking?.bookingNumber,
      branchId: booking?.branchId || d.branchId,
      driverId: String(d._id),
      driverName: d.name,
      driverPhone: d.phone,
      vehicleId,
      customerId: booking?.customerId,
      location: dto.location,
      notes: dto.notes,
      summary: `SOS from ${d.name}${booking?.bookingNumber ? ` on ${booking.bookingNumber}` : ' while on duty'}`,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: booking?.branchId || d.branchId,
      actorId: user.sub,
      action: 'driver.sos',
      entity: 'vehicleIncident',
      entityId: String(incident._id),
      after: { ticketNumber, bookingId: booking?._id, vehicleId, location: dto.location },
    });
    return {
      success: true,
      ticketNumber,
      incidentId: String(incident._id),
      message: 'Ops has been paged. Keep this screen open and stay safe.',
    };
  }

  async listMyAllowances(user: AuthUser, month?: string) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const base = /^\d{4}-\d{2}$/.test(String(month || '')) ? new Date(`${month}-01T00:00:00.000Z`) : new Date();
    const from = new Date(base.getFullYear(), base.getMonth(), 1);
    const to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
    return this.allowances.find({ companyId: user.companyId, driverId: String(d._id), date: { $gte: from, $lt: to } }).sort({ date: -1 }).lean();
  }

  async listAllowances(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = String(q.status);
    if (q.driverId) filter.driverId = String(q.driverId);
    if (q.branchId) {
      assertBranchAccess(user, q.branchId);
      filter.branchId = String(q.branchId);
    } else {
      applyBranchFence(filter, user);
    }
    const base = /^\d{4}-\d{2}$/.test(String(q.month || '')) ? new Date(`${q.month}-01T00:00:00.000Z`) : null;
    if (base) {
      const from = new Date(base.getFullYear(), base.getMonth(), 1);
      const to = new Date(from.getFullYear(), from.getMonth() + 1, 1);
      filter.date = { $gte: from, $lt: to };
    }
    return this.allowances.find(filter).sort({ date: -1 }).limit(500).lean();
  }

  async updateAllowance(user: AuthUser, id: string, dto: any) {
    const allowance: any = await this.allowances.findOne({ _id: id, companyId: user.companyId });
    if (!allowance) throw new NotFoundException('Allowance claim not found');
    assertResourceBranch(user, allowance.branchId);
    const status = String(dto?.status || '');
    if (!['approved', 'rejected', 'paid'].includes(status)) {
      throw new BadRequestException('Allowance status must be approved, rejected or paid');
    }
    allowance.status = status;
    allowance.approvedBy = user.sub;
    allowance.approvedAt = new Date();
    await allowance.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: allowance.branchId,
      actorId: user.sub,
      action: `driver.allowance.${status}`,
      entity: 'driverAllowance',
      entityId: String(allowance._id),
      after: { driverId: allowance.driverId, amount: allowance.amount, status },
    });
    return allowance;
  }

  async claimMyAllowance(user: AuthUser, dto: { type?: string; amount?: number; notes?: string; bookingId?: string }) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const type = ['food', 'night', 'overtime', 'other'].includes(String(dto?.type)) ? String(dto.type) : 'food';
    const amount = Number(dto?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) throw new BadRequestException('Allowance amount must be between 0 and 10000');
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const existing = await this.allowances.findOne({
      companyId: user.companyId, driverId: String(d._id), type, date: { $gte: start },
      status: { $in: ['pending', 'approved', 'paid'] },
    }).lean();
    if (existing) throw new BadRequestException(`A ${type} allowance claim already exists for today`);
    return this.allowances.create({
      companyId: user.companyId,
      branchId: d.branchId,
      driverId: String(d._id),
      bookingId: dto?.bookingId ? String(dto.bookingId) : undefined,
      type,
      amount: Math.round(amount * 100) / 100,
      date: new Date(),
      status: 'pending',
      notes: dto?.notes ? String(dto.notes).slice(0, 500) : undefined,
      createdBy: user.sub,
    });
  }

  async submitMyReturnInspection(user: AuthUser, dto: any) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const booking: any = await this.bookings.findOne({
      _id: dto?.bookingId,
      companyId: user.companyId,
      driverId: String(d._id),
    });
    if (!booking) throw new NotFoundException('Assigned booking not found');
    if (['Completed', 'Cancelled'].includes(String(booking.status))) {
      throw new BadRequestException('Completed or cancelled bookings are frozen');
    }
    return this.inspections.submitDriverReturn(user, booking, String(d._id), {
      ...dto,
      type: 'return',
      bookingId: String(booking._id),
    });
  }

  async reportDriverIncident(user: AuthUser, dto: any) {
    const d: any = await this.driverForUser(user);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    const activeBooking: any = await this.bookings.findOne({
      companyId: user.companyId,
      driverId: String(d._id),
      status: { $in: ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'] },
    }).lean();
    const vehicleId = String(dto?.vehicleId || activeBooking?.vehicleId || '');
    if (!vehicleId) throw new BadRequestException('No active trip vehicle is available for an incident report');
    if (activeBooking?.vehicleId && String(activeBooking.vehicleId) !== vehicleId) {
      throw new ForbiddenException('Drivers can report incidents only for their active vehicle');
    }
    const vehicle: any = await this.vehicles.findOne({ _id: vehicleId, companyId: user.companyId });
    if (!vehicle) throw new NotFoundException('Active vehicle not found');
    const description = String(dto?.description || '').trim();
    if (!description) throw new BadRequestException('Incident description is required');
    const now = new Date();
    const end = new Date(now.getTime() + 4 * 3600 * 1000);
    let block: any = null;
    try {
      block = await this.createBlock(user, vehicleId, {
        startAt: now.toISOString(),
        endAt: end.toISOString(),
        type: 'breakdown',
        reason: `Driver incident: ${description.slice(0, 300)}`,
      });
    } catch {
      // The active trip may already hold the slot. The incident must still be recorded.
    }
    const ticketNumber = await this.counters.next(`incident:${user.companyId}`, 'BD-', 6);
    const incident: any = await this.incidents.create({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      vehicleId,
      ticketNumber,
      reportedAt: now,
      type: INCIDENT_TYPES.includes(String(dto?.type) as any) ? String(dto.type) : 'breakdown',
      severity: ['low', 'medium', 'high', 'critical'].includes(String(dto?.severity)) ? dto.severity : 'high',
      status: 'Open',
      description: description.slice(0, 2000),
      location: dto?.location ? String(dto.location).slice(0, 200) : undefined,
      downtimeStart: now,
      downtimeEnd: end,
      blockId: block?._id ? String(block._id) : undefined,
      createdBy: user.sub,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      actorId: user.sub,
      action: 'driver.incident.reported',
      entity: 'vehicleIncident',
      entityId: String(incident._id),
      after: { ticketNumber, vehicleId, severity: incident.severity, bookingId: activeBooking ? String(activeBooking._id) : undefined },
    });
    return { success: true, incident };
  }

  private assertDriverBranch(user: AuthUser, d: any) {
    const ids = [d.branchId, ...(Array.isArray(d.branchIds) ? d.branchIds : [])].filter(Boolean);
    if (!user.allBranches && !ids.map(String).some((id) => (user.branchIds ?? []).includes(id))) {
      throw new NotFoundException('Driver not found');
    }
  }

  async getDriver(user: AuthUser, id: string) {
    if (this.isDriverUser(user)) {
      const own: any = await this.driverForUser(user);
      if (!own || String(own._id) !== String(id)) throw new NotFoundException('Driver not found');
      return own;
    }
    const d: any = await this.drivers.findById(id).lean();
    if (!d) throw new NotFoundException('Driver not found');
    assertSameCompany(user, d.companyId);
    this.assertDriverBranch(user, d);
    return this.sanitizeDriver(user, d);
  }

  async updateDriver(user: AuthUser, id: string, dto: any) {
    const d: any = await this.drivers.findById(id);
    if (!d) throw new NotFoundException('Driver not found');
    assertSameCompany(user, d.companyId);
    this.assertDriverBranch(user, d);
    this.assertDriverDates(dto);
    if (dto.licenseExpiry) dto.licenseExpiry = new Date(dto.licenseExpiry);
    if (dto.email !== undefined) dto.email = String(dto.email || '').trim().toLowerCase();
    if (dto.status) {
      dto.availability = dto.status === 'Available';
    }
    if (dto.documentReviewStatus) {
      if (!['pending', 'approved', 'rejected'].includes(String(dto.documentReviewStatus))) {
        throw new BadRequestException('Invalid document review status');
      }
      dto.documentReviewedBy = user.sub;
      dto.documentReviewedAt = new Date();
    }
    const changedFields = Object.keys(dto || {});
    Object.assign(d, dto);
    await d.save();
    await this.syncDriverLogin(d, dto);
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: d.branchId,
      actorId: user.sub,
      action: 'driver.updated',
      entity: 'driver',
      entityId: String(d._id),
      after: { fields: changedFields },
    });
    return d;
  }

  async deleteDriver(user: AuthUser, id: string) {
    const d: any = await this.drivers.findById(id);
    if (!d) throw new NotFoundException('Driver not found');
    assertSameCompany(user, d.companyId);
    this.assertDriverBranch(user, d);
    const [bookingRefs, rideRefs] = await Promise.all([
      this.bookings.countDocuments({ driverId: id }),
      this.rides.countDocuments({ driverId: id }),
    ]);
    if (bookingRefs > 0 || rideRefs > 0) {
      throw new BadRequestException(
        `Cannot delete driver: referenced by ${bookingRefs} booking(s) and ${rideRefs} ride(s)`,
      );
    }
    d.status = 'deleted' as any;
    d.availability = false;
    await d.save();

    // Deactivate the linked login and revoke every issued access/refresh token.
    const loginConds: any[] = [];
    if (d.email) loginConds.push({ email: String(d.email).toLowerCase() });
    if (d.phone) loginConds.push({ phone: d.phone });
    let deactivatedUsers = 0;
    const loginFilter = d.userId
      ? { _id: d.userId, companyId: d.companyId, role: 'DRIVER' }
      : loginConds.length
        ? { companyId: d.companyId, role: 'DRIVER', $or: loginConds }
        : null;
    if (loginFilter) {
      const res = await this.users.updateMany(loginFilter, {
        $set: { status: 'suspended' },
        $inc: { tokenVersion: 1 },
      });
      deactivatedUsers = res.modifiedCount || 0;
    }
    await this.auditLog.write({
      companyId: d.companyId,
      actorId: user.sub,
      action: 'driver.deleted',
      entity: 'driver',
      entityId: String(d._id),
      after: { status: 'deleted', deactivatedUsers },
    });
    return { success: true, message: 'Driver deleted successfully', deactivatedUsers };
  }

  async fleetHealth(user: AuthUser, branchId?: string) {
    const filter: any = { companyId: user.companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      filter.branchId = branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const [vehicles, drivers, activeBookings] = await Promise.all([
      this.vehicles.find(filter).lean(),
      this.drivers.find({ ...filter, status: { $ne: 'deleted' } }).lean(),
      this.bookings
        .find({
          companyId: user.companyId,
          status: { $in: ['Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'] },
          ...(filter.branchId ? { branchId: filter.branchId } : {}),
        })
        .select('bookingNumber status scheduledAt trip vehicleId driverId paymentSummary')
        .lean(),
    ]);
    const now = Date.now();
    const in30Days = now + 30 * 24 * 3600 * 1000;
    const expiringDocuments: any[] = [];
    for (const v of vehicles as any[]) {
      for (const doc of Array.isArray(v.documents) ? v.documents : []) {
        const raw = doc?.expiryDate || doc?.expiresAt || doc?.validTill || doc?.expiry;
        const ts = raw ? new Date(raw).getTime() : NaN;
        if (Number.isFinite(ts) && ts <= in30Days) {
          expiringDocuments.push({
            vehicleId: String(v._id),
            registrationNumber: v.registrationNumber,
            documentType: doc?.type || doc?.name || 'Document',
            expiryDate: raw,
            expired: ts < now,
          });
        }
      }
    }
    const statusCounts = (vehicles as any[]).reduce((acc: any, v: any) => {
      acc[v.status || 'Unknown'] = (acc[v.status || 'Unknown'] || 0) + 1;
      return acc;
    }, {});
    const overdueReturns = (activeBookings as any[]).filter((b) => {
      const returnAt = b.trip?.returnAt || b.trip?.returnDate;
      return returnAt && new Date(returnAt).getTime() < now && b.status === 'Ride In Progress';
    });
    const unpaidActive = (activeBookings as any[]).filter(
      (b) => Number(b.paymentSummary?.balance || 0) > 0.009,
    );
    return {
      summary: {
        vehicles: vehicles.length,
        drivers: drivers.length,
        availableVehicles: statusCounts.Available || 0,
        onTripVehicles: statusCounts['On Trip'] || 0,
        maintenanceVehicles: statusCounts.Maintenance || 0,
        activeBookings: activeBookings.length,
        expiringDocuments: expiringDocuments.length,
        overdueReturns: overdueReturns.length,
        unpaidActive: unpaidActive.length,
      },
      statusCounts,
      expiringDocuments: expiringDocuments.sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime()),
      exceptions: {
        overdueReturns,
        unpaidActive,
        missingDocuments: (vehicles as any[])
          .filter((v) => !Array.isArray(v.documents) || v.documents.length === 0)
          .map((v) => ({ vehicleId: String(v._id), registrationNumber: v.registrationNumber })),
        unassignedActive: (activeBookings as any[]).filter((b) => !b.vehicleId || !b.driverId),
      },
    };
  }

  async eligibleDrivers(companyId: string, branchId?: string, assetClass?: string) {
    const filter: any = { companyId, status: 'Available' };
    if (branchId && branchId !== 'all') filter.branchIds = branchId;
    const rows: any[] = await this.drivers.find(filter).limit(100).lean();
    if (!assetClass) return rows.slice(0, 50);
    return rows.filter((d) => this.compliance.evaluateDriver(assetClass, d).allowed).slice(0, 50);
  }

  async setDriverStatus(user: AuthUser, id: string, status: string) {
    const d: any = await this.drivers.findById(id);
    if (!d) throw new NotFoundException('Driver not found');
    assertSameCompany(user, d.companyId);
    this.assertDriverBranch(user, d);
    const previous = d.status;
    d.status = status;
    d.availability = status === 'Available';
    await d.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: d.branchId,
      actorId: user.sub,
      action: 'driver.status.updated',
      entity: 'driver',
      entityId: String(d._id),
      before: { status: previous },
      after: { status },
    });
    return d;
  }

  // ---- Rides ----
  async createRide(user: AuthUser, dto: CreateRideDto) {
    const booking: any = await this.bookings.findById(dto.bookingId).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    if (this.isDriverUser(user)) {
      const own: any = await this.driverForUser(user);
      if (!own || String(booking.driverId) !== String(own._id)) throw new NotFoundException('Booking not found');
    }
    assertResourceBranch(user, booking.branchId);

    // If an active ride already exists for this booking, return it instead of creating duplicates
    const existingRide = await this.rides.findOne({
      companyId: user.companyId,
      bookingId: dto.bookingId,
      status: { $ne: 'Cancelled' },
    }).sort({ createdAt: -1 });
    if (existingRide) {
      return existingRide;
    }

    const rideNumber = await this.counters.next(`ride:${user.companyId}`, 'RD-', 6);
    const otp = crypto.randomInt(1000, 9999).toString();
    const ride = await this.rides.create({
      rideNumber,
      companyId: user.companyId,
      branchId: booking.branchId,
      bookingId: dto.bookingId,
      driverId: dto.driverId ?? booking.driverId,
      vehicleId: dto.vehicleId ?? booking.vehicleId,
      scheduledPickup: dto.scheduledPickup ? new Date(dto.scheduledPickup) : booking.scheduledAt,
      status: 'Scheduled',
      otp,
    });
    return ride;
  }

  async getRideByBooking(user: AuthUser, bookingId: string) {
    if (this.isDriverUser(user)) {
      const booking: any = await this.bookings.findOne({ _id: bookingId, companyId: user.companyId }).select('driverId').lean();
      const own: any = await this.driverForUser(user);
      if (!booking || !own || String(booking.driverId) !== String(own._id)) {
        throw new NotFoundException('Ride not found');
      }
    }
    const ride: any = await this.rides.findOne({
      companyId: user.companyId,
      bookingId,
    }).sort({ createdAt: -1 });
    if (ride) assertResourceBranch(user, ride.branchId);
    return ride;
  }

  async rideAction(user: AuthUser, rideId: string, dto: RideActionDto) {
    const ride: any = await this.rides.findById(rideId);
    if (!ride) throw new NotFoundException('Ride not found');
    assertSameCompany(user, ride.companyId);
    if (this.isDriverUser(user)) {
      const own: any = await this.driverForUser(user);
      if (!own || String(ride.driverId) !== String(own._id)) throw new NotFoundException('Ride not found');
    }
    assertResourceBranch(user, ride.branchId);
    if (dto.clientActionId && ride.lastClientActionId === dto.clientActionId) {
      return ride;
    }
    let booking: any = ride.bookingId ? await this.bookings.findById(ride.bookingId) : null;

    const transition = async (to: string, patch?: Record<string, any>, allowInvalidTransition = false) => {
      if (!booking) return null;
      booking = await this.state.transition(booking, to, {
        actorId: user.sub,
        actorRole: user.role,
        source: `driver.ride_${String(dto.action).toLowerCase()}`,
        patch,
        allowInvalidTransition,
      });
      return booking;
    };

    switch (dto.action) {
      case 'Accept':
        ride.status = 'Accepted';
        if (ride.driverId) await this.drivers.updateOne({ _id: ride.driverId }, { $set: { status: 'Assigned' } });
        if (booking && booking.status === 'Driver Assigned') await transition('Driver Accepted');
        this.events.publish('driver.accepted', ride.companyId, {
          rideId: String(ride._id), bookingId: ride.bookingId, driverId: ride.driverId,
          customerId: booking?.customerId, vehicleId: ride.vehicleId,
        });
        break;
      case 'Reject':
        ride.status = 'Rejected';
        ride.rejectReason = dto.reason;
        if (
          booking &&
          ['Driver Assigned', 'Driver Accepted', 'Driver Arrived'].includes(String(booking.status))
        ) {
          await transition('Confirmed', { driverId: null }, true);
          await this.state.releaseDriverIfIdle({
            companyId: ride.companyId,
            driverId: ride.driverId,
            _id: ride.bookingId,
          });
        }
        break;
      case 'NoShow':
        ride.status = 'Cancelled';
        ride.rejectReason = dto.reason || 'Customer no-show';
        if (booking && !['Completed', 'Cancelled', 'No Show'].includes(String(booking.status))) {
          await transition('No Show', { reason: dto.reason || 'Customer no-show' }, true);
          await this.state.releaseDriverIfIdle({
            companyId: ride.companyId,
            driverId: ride.driverId,
            _id: ride.bookingId,
          });
        }
        break;
      case 'Arrived':
        ride.status = 'Arrived';
        ride.actualArrival = new Date();
        if (booking) {
          if (booking.status === 'Driver Assigned') await transition('Driver Accepted');
          if (['Driver Assigned', 'Driver Accepted'].includes(booking.status)) {
            await transition('Driver Arrived');
          }
        }
        this.events.publish('driver.arrived', ride.companyId, {
          rideId: String(ride._id), bookingId: ride.bookingId, driverId: ride.driverId,
          customerId: booking?.customerId, vehicleId: ride.vehicleId,
        });
        break;
      case 'Start':
        if (ride.otp && dto.otp && dto.otp !== ride.otp) {
          throw new BadRequestException('Invalid ride OTP');
        }
        if (ride.driverId) {
          const shiftDriver: any = await this.drivers
            .findOne({ _id: ride.driverId, companyId: ride.companyId })
            .select('dutyStartedAt maxDutyHours')
            .lean();
          const startedAt = shiftDriver?.dutyStartedAt
            ? new Date(shiftDriver.dutyStartedAt).getTime()
            : null;
          const maxDutyHours = Math.max(1, Number(shiftDriver?.maxDutyHours || 10));
          if (startedAt && Date.now() - startedAt >= maxDutyHours * 3_600_000) {
            throw new BadRequestException(
              `Duty limit reached (${maxDutyHours}h). Take the required rest before starting another trip.`,
            );
          }
        }
        if (booking) {
          if (booking.status === 'Driver Assigned') await transition('Driver Accepted');
          if (['Driver Assigned', 'Driver Accepted'].includes(booking.status)) {
            await transition('Driver Arrived');
          }
          await transition('Ride Started');
          await transition('Ride In Progress');
        }
        ride.status = 'Started';
        ride.startedAt = new Date();
        if (dto.startKm) ride.startKm = dto.startKm;
        if (ride.driverId) await this.drivers.updateOne({ _id: ride.driverId }, { $set: { status: 'On Duty' } });
        // The booking transition above already updated the allocation metadata;
        // derive the vehicle status from the ledger instead of overwriting it.
        if (ride.vehicleId) await this.allocations.refreshVehicleStatus(ride.companyId, String(ride.vehicleId));
        this.events.publish('ride.started', ride.companyId, {
          rideId: String(ride._id), bookingId: ride.bookingId, driverId: ride.driverId,
          customerId: booking?.customerId, vehicleId: ride.vehicleId,
        });
        break;
      case 'Complete':
        // Completion gates run before the ride is marked done, so a failed
        // gate leaves the trip open instead of reporting a false completion.
        if (booking) {
          await transition('Completed', {}, booking.status === 'Driver Arrived');
        }
        ride.status = 'Completed';
        ride.endedAt = new Date();
        if (dto.endKm) ride.endKm = dto.endKm;
        if (ride.startKm && ride.endKm) ride.extraKm = Math.max(0, ride.endKm - ride.startKm);
        ride.toll = dto.toll ?? ride.toll;
        ride.parking = dto.parking ?? ride.parking;
        ride.waitingMinutes = dto.waitingMinutes ?? ride.waitingMinutes;
        ride.notes = dto.notes ?? ride.notes;
        if (ride.vehicleId && ride.endKm !== undefined) {
          await this.vehicles.updateOne({ _id: ride.vehicleId }, { $set: { currentKm: ride.endKm } });
        }
        break;
      default:
        throw new BadRequestException('Unknown action');
    }
    if (dto.clientActionId) {
      ride.lastClientActionId = dto.clientActionId;
      ride.lastClientActionAt = new Date();
    }
    await ride.save();
    if (ride.status === 'Completed') {
      this.events.publish('ride.completed', ride.companyId, {
        rideId: String(ride._id), bookingId: ride.bookingId, driverId: ride.driverId,
        customerId: booking?.customerId, vehicleId: ride.vehicleId,
        summary: `Ride ${ride.rideNumber} completed`,
      });
    }
    return ride;
  }

  async dispatchBoard(user: AuthUser) {
    const dispatchFilter: any = {
      companyId: user.companyId,
      status: { $in: ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress', 'Completed'] },
    };
    applyBranchFence(dispatchFilter, user);
    const bookings = await this.bookings
      .find(dispatchFilter)
      .sort({ scheduledAt: 1 })
      .limit(200)
      .lean();

    // Collect distinct IDs for batch population
    const vehicleIds = Array.from(new Set(bookings.map((b: any) => b.vehicleId).filter(Boolean)));
    const driverIds = Array.from(new Set(bookings.map((b: any) => b.driverId).filter(Boolean)));
    const customerIds = Array.from(new Set(bookings.map((b: any) => b.customerId).filter(Boolean)));
    const bookingIds = bookings.map((b: any) => String(b._id));

    const [vehicles, drivers, customers, rides] = await Promise.all([
      vehicleIds.length
        ? this.vehicles.find({ _id: { $in: vehicleIds } }).select('registrationNumber make model category fuelType currentKm status branchId').lean()
        : [],
      driverIds.length
        ? this.drivers.find({ _id: { $in: driverIds } }).select('name phone licenseNumber rating status branchIds availability').lean()
        : [],
      customerIds.length
        ? this.customers.find({ _id: { $in: customerIds } }).select('name phone email customerNumber city').lean()
        : [],
      bookingIds.length
        ? this.rides.find({ companyId: user.companyId, bookingId: { $in: bookingIds } }).sort({ createdAt: -1 }).lean()
        : [],
    ]);

    const vehicleMap = new Map<string, any>();
    for (const v of vehicles as any[]) vehicleMap.set(String(v._id), v);

    const driverMap = new Map<string, any>();
    for (const d of drivers as any[]) driverMap.set(String(d._id), d);

    const customerMap = new Map<string, any>();
    for (const c of customers as any[]) customerMap.set(String(c._id), c);

    const rideMap = new Map<string, any>();
    for (const r of rides as any[]) {
      const bId = String(r.bookingId);
      if (!rideMap.has(bId)) {
        rideMap.set(bId, r);
      }
    }

    const groups: Record<string, any[]> = {
      unassigned: [], assigned: [], accepted: [], arrived: [], started: [], in_progress: [], completed: [],
    };
    for (const b of bookings as any[]) {
      const v = b.vehicleId ? vehicleMap.get(String(b.vehicleId)) : null;
      const d = b.driverId ? driverMap.get(String(b.driverId)) : null;
      const c = b.customerId ? customerMap.get(String(b.customerId)) : null;
      const r = rideMap.get(String(b._id)) || null;

      const enriched: any = {
        ...b,
        vehicle: v || b.vehicle || null,
        driver: d || b.driver || null,
        customer: c || b.customer || null,
        ride: r,
        vehicleReg: v?.registrationNumber || b.vehicleReg || null,
        driverName: d?.name || b.driverName || null,
        driverPhone: d?.phone || b.driverPhone || null,
        customerName: c?.name || b.customerName || b.customer?.name || null,
        customerPhone: c?.phone || b.customerPhone || b.customer?.phone || null,
        pickupLocation: b.trip?.pickup || b.pickupLocation || null,
        dropoffLocation: b.trip?.drop || b.dropoffLocation || null,
      };

      switch (b.status) {
        case 'Confirmed': groups.unassigned.push(enriched); break;
        case 'Driver Assigned': groups.assigned.push(enriched); break;
        case 'Driver Accepted': groups.accepted.push(enriched); break;
        case 'Driver Arrived': groups.arrived.push(enriched); break;
        case 'Ride Started': groups.started.push(enriched); break;
        case 'Ride In Progress': groups.in_progress.push(enriched); break;
        case 'Completed': groups.completed.push(enriched); break;
        default: groups.unassigned.push(enriched); break;
      }
    }
    return { success: true, data: groups };
  }

  async transferVehicle(
    user: AuthUser,
    id: string,
    dto: { branchId?: string; projectSiteId?: string; reason?: string },
  ) {
    const v: any = await this.vehicles.findById(id);
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
    assertResourceBranch(user, v.branchId);
    if (['On Trip', 'Maintenance'].includes(String(v.status))) {
      throw new BadRequestException('On-trip or maintenance assets cannot be transferred');
    }
    const [bookingRefs, rideRefs] = await Promise.all([
      this.bookings.countDocuments({
        companyId: user.companyId,
        vehicleId: id,
        status: { $in: ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'] },
      }),
      this.rides.countDocuments({
        companyId: user.companyId,
        vehicleId: id,
        status: { $in: ['Assigned', 'Accepted', 'Arrived', 'Started', 'In Progress'] },
      }),
    ]);
    if (bookingRefs > 0 || rideRefs > 0) {
      throw new BadRequestException('Vehicle has active bookings/rides and cannot be transferred');
    }
    const targetBranchId = dto.branchId ? String(dto.branchId) : v.branchId;
    if (dto.branchId) {
      assertBranchAccess(user, dto.branchId);
      if (!Types.ObjectId.isValid(dto.branchId)) throw new BadRequestException('Invalid target branch');
      const branch = await this.conn.collection('branches').findOne({
        _id: new Types.ObjectId(dto.branchId),
        companyId: user.companyId,
        status: { $ne: 'deleted' },
      });
      if (!branch) throw new NotFoundException('Target branch not found');
    }
    if (dto.projectSiteId) {
      const site = await this.projectSites.findOne({
        _id: dto.projectSiteId,
        companyId: user.companyId,
        active: true,
      }).lean();
      if (!site) throw new NotFoundException('Project site not found');
      if (site.branchId && targetBranchId && String(site.branchId) !== String(targetBranchId)) {
        throw new BadRequestException('Project site belongs to a different branch');
      }
    }
    const entry = {
      action: 'transfer',
      at: new Date(),
      by: user.sub || user.email,
      fromBranchId: v.branchId,
      toBranchId: targetBranchId,
      fromProjectSiteId: v.projectSiteId,
      toProjectSiteId: dto.projectSiteId ?? v.projectSiteId,
      reason: dto.reason ? String(dto.reason).slice(0, 500) : undefined,
    };
    if (dto.branchId) v.branchId = targetBranchId;
    if (dto.projectSiteId !== undefined) v.projectSiteId = dto.projectSiteId || undefined;
    v.lifecycle = [...(v.lifecycle || []), entry].slice(-200);
    await v.save();
    await this.allocations.moveAssetBranch(user.companyId, String(v._id), targetBranchId);
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: targetBranchId,
      actorId: user.sub,
      action: 'fleet.vehicle.transferred',
      entity: 'vehicle',
      entityId: String(v._id),
      before: { branchId: entry.fromBranchId, projectSiteId: entry.fromProjectSiteId },
      after: { branchId: entry.toBranchId, projectSiteId: entry.toProjectSiteId, reason: entry.reason },
    });
    return v;
  }

  async deleteVehicle(user: AuthUser, id: string) {
    const v: any = await this.vehicles.findById(id);
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
    assertResourceBranch(user, v.branchId);
    const [bookingRefs, rideRefs] = await Promise.all([
      this.bookings.countDocuments({
        companyId: user.companyId,
        vehicleId: id,
        status: { $in: ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'] },
      }),
      this.rides.countDocuments({
        companyId: user.companyId,
        vehicleId: id,
        status: { $in: ['Assigned', 'Accepted', 'Arrived', 'Started', 'In Progress'] },
      }),
    ]);
    if (bookingRefs > 0 || rideRefs > 0) {
      throw new BadRequestException(`Cannot delete vehicle: actively assigned to ${bookingRefs} booking(s) and ${rideRefs} ride(s)`);
    }
    v.status = 'Retired';
    await this.allocations.releaseAsset(user.companyId, String(v._id));
    v.lifecycle = [...(v.lifecycle || []), {
      action: 'retired',
      at: new Date(),
      by: user.sub || user.email,
      reason: 'Retired from fleet management',
    }].slice(-200);
    await v.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: v.branchId,
      actorId: user.sub,
      action: 'fleet.vehicle.retired',
      entity: 'vehicle',
      entityId: String(v._id),
      after: { status: 'Retired' },
    });
    return { success: true, message: 'Vehicle retired successfully' };
  }
}
