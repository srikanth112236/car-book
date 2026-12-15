import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import * as crypto from 'crypto';
import { RelayHub, RelayHubDocument } from './schemas/relay-hub.schema';
import {
  RelayLeg,
  RelayLegDocument,
  RELAY_LEG_ACTIVE,
  RELAY_LEG_TERMINAL,
  canTransitionRelayLeg,
} from './schemas/relay-leg.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { TelematicsPosition, TelematicsPositionDocument } from '../fleet/schemas/telematics-position.schema';
import { BookingsService } from '../bookings/bookings.service';
import { BookingStateService } from '../bookings/booking-state.service';
import { AssetAllocationService } from '../common/allocation/asset-allocation.service';
import { FleetComplianceService } from '../fleet/fleet-compliance.service';
import { EventsService } from '../events/events.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import {
  applyBranchFence,
  assertBranchAccess,
  assertResourceBranch,
  assertSameCompany,
} from '../common/utils/scope.util';
import { round2 } from '../common/utils/money.util';
import {
  allocateFareShares,
  normalizeRelayLegs,
  signLegTrackingToken,
  verifyLegTrackingToken,
  type RelayHubLike,
} from './relay.util';
import {
  AssignRelayLegDto,
  CancelRelayJourneyDto,
  CreateRelayBookingDto,
  CreateRelayHubDto,
  EscalateRelayLegDto,
  ReplaceRelayLegDto,
  SettleRelayLegDto,
  TransitionRelayLegDto,
  UpdateRelayHubDto,
  VerifyRelayQrDto,
} from './dto/relay.dto';

const RELAY_TRACKING_TTL_MS = 7 * 24 * 3_600_000;
const ACTIVE_LEG_STATUSES = [...RELAY_LEG_ACTIVE];

@Injectable()
export class RelayService {
  private readonly logger = new Logger(RelayService.name);

  constructor(
    @InjectModel(RelayHub.name) private readonly hubs: Model<RelayHubDocument>,
    @InjectModel(RelayLeg.name) private readonly relayLegs: Model<RelayLegDocument>,
    @InjectModel(Booking.name) private readonly bookings: Model<BookingDocument>,
    @InjectModel(Vehicle.name) private readonly vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private readonly drivers: Model<DriverDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    @InjectModel(TelematicsPosition.name) private readonly positions: Model<TelematicsPositionDocument>,
    private readonly bookingsService: BookingsService,
    private readonly state: BookingStateService,
    private readonly allocations: AssetAllocationService,
    private readonly compliance: FleetComplianceService,
    private readonly events: EventsService,
    private readonly auditLog: AuditLogService,
  ) {}

  private secret(): string {
    return String(
      process.env.PUBLIC_BOOKING_SECRET ||
        process.env.MEDIA_SIGNING_SECRET ||
        'dev-public-booking-secret-change-me',
    );
  }

  private isDriverUser(user: AuthUser) {
    return Boolean((user as any).isDriver) || user.role === 'DRIVER';
  }

  private hasPermission(user: AuthUser, permission: string) {
    return (
      user.isTenantAdmin === true ||
      user.role === 'TENANT_ADMIN' ||
      (user.permissions || []).includes('*') ||
      (user.permissions || []).includes(permission)
    );
  }

  private requireStaff(user: AuthUser, permissions: string[]) {
    if (this.isDriverUser(user)) throw new ForbiddenException('Drivers cannot perform this relay action');
    if (permissions.some((permission) => this.hasPermission(user, permission))) return;
    throw new ForbiddenException('You do not have permission for this relay action');
  }

  private async ownDriverId(user: AuthUser): Promise<string | null> {
    if (!this.isDriverUser(user)) return null;
    const or: any[] = [];
    if (user.sub) or.push({ userId: String(user.sub) });
    if (user.email) or.push({ email: String(user.email).toLowerCase() });
    if (!or.length) return null;
    const driver: any = await this.drivers
      .findOne({ companyId: user.companyId, $or: or })
      .select('_id')
      .lean();
    return driver ? String(driver._id) : null;
  }

  private async assertLegOperator(user: AuthUser, leg: any) {
    if (this.isDriverUser(user)) {
      const ownId = await this.ownDriverId(user);
      if (!ownId || String(leg.driverId || '') !== ownId) {
        throw new NotFoundException('Relay leg not found');
      }
      return;
    }
    this.requireStaff(user, ['bookings.edit', 'drivers.assign', 'inspection.manage']);
  }

  private trackingTokenFor(leg: any) {
    const exp = new Date(leg.trackingTokenExpiresAt || new Date(Date.now() + RELAY_TRACKING_TTL_MS));
    const token = signLegTrackingToken(
      {
        legId: String(leg._id),
        bookingId: String(leg.bookingId),
        companyId: String(leg.companyId),
        exp: exp.getTime(),
        scope: 'leg-tracking',
      },
      this.secret(),
    );
    return {
      token,
      path: `/book/relay/${encodeURIComponent(String(leg._id))}?token=${encodeURIComponent(token)}`,
      expiresAt: exp,
    };
  }

  private newLegQrTokens(bookingNumber: string, legNumber: number) {
    const random = crypto.randomBytes(8).toString('hex').toUpperCase();
    return {
      pickupQrToken: `LRP-${bookingNumber}-L${legNumber}-${random}`,
      dropoffQrToken: `LRD-${bookingNumber}-L${legNumber}-${random}`,
    };
  }

  private legView(
    leg: any,
    opts: {
      includeSecrets?: boolean;
      includeTracking?: boolean;
      clientSafe?: boolean;
      vehicleMap?: Map<string, any>;
      driverMap?: Map<string, any>;
    } = {},
  ) {
    const raw = typeof leg?.toObject === 'function' ? leg.toObject() : { ...(leg || {}) };
    const out: any = { ...raw, _id: String(raw._id), bookingId: String(raw.bookingId) };
    if (opts.vehicleMap && raw.vehicleId) out.vehicle = opts.vehicleMap.get(String(raw.vehicleId)) || null;
    if (opts.driverMap && raw.driverId) out.driver = opts.driverMap.get(String(raw.driverId)) || null;
    if (!opts.includeSecrets) {
      delete out.pickupQrToken;
      delete out.dropoffQrToken;
    }
    if (opts.includeTracking) {
      const tracking = this.trackingTokenFor(raw);
      out.trackingToken = tracking.token;
      out.trackingPath = tracking.path;
      out.trackingExpiresAt = tracking.expiresAt;
    } else {
      delete out.trackingToken;
      delete out.trackingPath;
    }
    if (opts.clientSafe) {
      delete out.history;
      delete out.escalations;
      if (out.settlement) {
        out.settlement = {
          status: out.settlement.status,
          customerFareShare: out.settlement.customerFareShare,
        };
      }
    }
    return out;
  }

  private async mapResources(companyId: string, legs: any[]) {
    const vehicleIds = [...new Set(legs.map((leg) => leg.vehicleId).filter(Boolean).map(String))];
    const driverIds = [...new Set(legs.map((leg) => leg.driverId).filter(Boolean).map(String))];
    const [vehicles, drivers] = await Promise.all([
      vehicleIds.length
        ? this.vehicles
            .find({ companyId, _id: { $in: vehicleIds } })
            .select('registrationNumber make model assetClass status')
            .lean()
        : [],
      driverIds.length
        ? this.drivers
            .find({ companyId, _id: { $in: driverIds } })
            .select('name phone status rating')
            .lean()
        : [],
    ]);
    const vehicleMap = new Map<string, any>(
      (vehicles as any[]).map((v: any) => [
        String(v._id),
        {
          id: String(v._id),
          registrationNumber: v.registrationNumber,
          name: [v.make, v.model].filter(Boolean).join(' ') || v.registrationNumber,
          assetClass: v.assetClass,
          status: v.status,
        },
      ]),
    );
    const driverMap = new Map<string, any>(
      (drivers as any[]).map((d: any) => [
        String(d._id),
        {
          id: String(d._id),
          name: d.name,
          phone: d.phone,
          rating: d.rating,
          status: d.status,
        },
      ]),
    );
    return { vehicleMap, driverMap };
  }

  private async viewLegs(
    companyId: string,
    legs: any[],
    opts: {
      includeSecrets?: boolean;
      includeTracking?: boolean;
      clientSafe?: boolean;
    } = {},
  ) {
    const { vehicleMap, driverMap } = await this.mapResources(companyId, legs);
    return legs.map((leg) =>
      this.legView(leg, { ...opts, vehicleMap, driverMap }),
    );
  }

  private async findLegOrThrow(user: AuthUser, legId: string) {
    if (!isValidObjectId(legId)) throw new NotFoundException('Relay leg not found');
    const leg: any = await this.relayLegs.findOne({ _id: legId, companyId: user.companyId });
    if (!leg) throw new NotFoundException('Relay leg not found');
    assertSameCompany(user, leg.companyId);
    assertResourceBranch(user, leg.branchId);
    const parent: any = await this.bookings.findOne({ _id: leg.bookingId, companyId: leg.companyId }).lean();
    if (!parent) throw new NotFoundException('Parent booking not found');
    return { leg, parent };
  }

  private async findParentOrThrow(user: AuthUser, bookingId: string) {
    if (!isValidObjectId(bookingId)) throw new NotFoundException('Relay journey not found');
    const parent: any = await this.bookings.findOne({ _id: bookingId, companyId: user.companyId }).lean();
    if (!parent || !parent.isRelay) throw new NotFoundException('Relay journey not found');
    assertSameCompany(user, parent.companyId);
    assertResourceBranch(user, parent.branchId);
    return parent;
  }

  // ---- Relay hubs ----

  async listHubs(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.active === 'true' || q.active === true) filter.active = true;
    if (q.active === 'false' || q.active === false) filter.active = false;
    if (q.city) filter.city = { $regex: String(q.city).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    if (q.search) {
      const rx = new RegExp(String(q.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 80), 'i');
      filter.$or = [{ name: rx }, { code: rx }, { city: rx }, { address: rx }];
    }
    const rows = await this.hubs.find(filter).sort({ active: -1, name: 1 }).limit(200).lean();
    return { success: true, data: rows };
  }

  async createHub(user: AuthUser, dto: CreateRelayHubDto) {
    this.requireStaff(user, ['settings.manage']);
    if (dto.branchId) assertBranchAccess(user, dto.branchId);
    const code = String(dto.code || '').trim().toUpperCase();
    if (!code) throw new BadRequestException('Hub code is required');
    const existing = await this.hubs.findOne({ companyId: user.companyId, code }).lean();
    if (existing) throw new ConflictException(`Relay hub code ${code} already exists`);
    const created = await this.hubs.create({
      companyId: user.companyId,
      name: String(dto.name || '').trim(),
      code,
      branchId: dto.branchId,
      city: dto.city ? String(dto.city).trim() : undefined,
      state: dto.state ? String(dto.state).trim() : undefined,
      address: String(dto.address || '').trim(),
      lat: dto.lat,
      lng: dto.lng,
      contactName: dto.contactName ? String(dto.contactName).trim() : undefined,
      contactPhone: dto.contactPhone ? String(dto.contactPhone).trim() : undefined,
      bufferMinutes: Math.max(0, Math.min(720, Number(dto.bufferMinutes ?? 30))),
      active: dto.active !== false,
      notes: dto.notes ? String(dto.notes).slice(0, 1000) : undefined,
      createdBy: user.sub,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: dto.branchId,
      actorId: user.sub,
      action: 'relay.hub_created',
      entity: 'relay_hub',
      entityId: String(created._id),
      after: { name: created.name, code: created.code, bufferMinutes: created.bufferMinutes },
    });
    return { success: true, data: created.toObject() };
  }

  async updateHub(user: AuthUser, id: string, dto: UpdateRelayHubDto) {
    this.requireStaff(user, ['settings.manage']);
    if (!isValidObjectId(id)) throw new NotFoundException('Relay hub not found');
    const hub: any = await this.hubs.findOne({ _id: id, companyId: user.companyId });
    if (!hub) throw new NotFoundException('Relay hub not found');
    if (hub.branchId) assertResourceBranch(user, hub.branchId);
    if (dto.branchId) assertBranchAccess(user, dto.branchId);
    if (dto.code && String(dto.code).trim().toUpperCase() !== hub.code) {
      const code = String(dto.code).trim().toUpperCase();
      const duplicate = await this.hubs.findOne({ companyId: user.companyId, code, _id: { $ne: hub._id } }).lean();
      if (duplicate) throw new ConflictException(`Relay hub code ${code} already exists`);
      hub.code = code;
    }
    const fields = [
      'name',
      'branchId',
      'city',
      'state',
      'address',
      'lat',
      'lng',
      'contactName',
      'contactPhone',
      'notes',
    ];
    for (const field of fields) {
      if ((dto as any)[field] !== undefined) hub[field] = (dto as any)[field];
    }
    if (dto.bufferMinutes !== undefined) hub.bufferMinutes = Math.max(0, Math.min(720, Number(dto.bufferMinutes)));
    if (dto.active !== undefined) hub.active = Boolean(dto.active);
    await hub.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: hub.branchId,
      actorId: user.sub,
      action: 'relay.hub_updated',
      entity: 'relay_hub',
      entityId: String(hub._id),
      after: { name: hub.name, code: hub.code, active: hub.active, bufferMinutes: hub.bufferMinutes },
    });
    return { success: true, data: hub.toObject() };
  }

  async removeHub(user: AuthUser, id: string) {
    this.requireStaff(user, ['settings.manage']);
    if (!isValidObjectId(id)) throw new NotFoundException('Relay hub not found');
    const hub: any = await this.hubs.findOne({ _id: id, companyId: user.companyId });
    if (!hub) throw new NotFoundException('Relay hub not found');
    if (hub.branchId) assertResourceBranch(user, hub.branchId);
    hub.active = false;
    await hub.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: hub.branchId,
      actorId: user.sub,
      action: 'relay.hub_disabled',
      entity: 'relay_hub',
      entityId: String(hub._id),
      after: { active: false },
    });
    return { success: true };
  }

  // ---- Relay journeys ----

  async createRelayBooking(user: AuthUser, dto: CreateRelayBookingDto) {
    this.requireStaff(user, ['bookings.create']);
    if (dto.withDriver === false) {
      throw new BadRequestException('Relay bookings are chauffeur-driven in phase 1; self-drive relay is not supported yet');
    }
    const legInputs = Array.isArray(dto.legs) ? dto.legs : [];
    if (legInputs.length < 2 || legInputs.length > 8) {
      throw new BadRequestException('A relay journey needs between 2 and 8 legs');
    }
    const hubIds = [
      ...new Set(
        legInputs
          .flatMap((leg) => [leg.fromHubId, leg.toHubId])
          .filter(Boolean)
          .map(String),
      ),
    ];
    for (const hubId of hubIds) {
      if (!isValidObjectId(hubId)) throw new BadRequestException('Invalid relay hub id');
    }
    const hubRows: any[] = hubIds.length
      ? await this.hubs.find({ companyId: user.companyId, _id: { $in: hubIds } }).lean()
      : [];
    const hubsById = new Map<string, RelayHubLike>(
      hubRows.map((hub: any) => [String(hub._id), hub as RelayHubLike]),
    );
    for (const hubId of hubIds) {
      const hub: any = hubsById.get(hubId);
      if (!hub) throw new NotFoundException('Relay hub not found');
      if (hub.active === false) throw new BadRequestException(`Relay hub ${hub.name || hub.code} is inactive`);
    }
    const plan = normalizeRelayLegs(legInputs as any, hubsById, {
      defaultBufferMinutes: dto.handoffBufferMinutes ?? 30,
    });

    const parentTrip: Record<string, any> = {
      ...(dto.trip || {}),
      pickup: plan.legs[0].pickupAddress,
      drop: plan.legs[plan.legs.length - 1].dropoffAddress,
      stops: plan.legs.slice(0, -1).map((leg) => ({
        name: leg.toHub?.name || `Handoff ${leg.sequence}`,
        address: leg.dropoffAddress,
        hubId: leg.toHubId,
        hubCode: leg.toHub?.code,
        city: leg.toHub?.city,
        scheduledAt: leg.scheduledAt.toISOString(),
      })),
      relay: { legCount: plan.legs.length, hubs: plan.hubIds },
    };

    const parentDto: any = {
      bookingType: 'relay-chauffeur',
      assetClass: dto.assetClass || 'car',
      trip: parentTrip,
      stops: parentTrip.stops,
      manifest: dto.manifest,
      customerId: dto.customerId,
      leadId: dto.leadId,
      branchId: dto.branchId,
      packageId: dto.packageId,
      rateCardId: dto.rateCardId,
      withDriver: true,
      estimatedKm: dto.estimatedKm ?? plan.totalKm,
      estimatedHours: dto.estimatedHours ?? plan.totalHours,
      units: dto.units,
      driverDays: dto.driverDays,
      discount: dto.discount,
      discountCode: dto.discountCode,
      taxRate: dto.taxRate,
      scheduledAt: plan.firstStart.toISOString(),
      notes: dto.notes,
      projectSiteId: dto.projectSiteId,
      loadDetails: dto.loadDetails,
    };

    const parent: any = await this.bookingsService.createBooking(user, parentDto);

    const total = Number(parent.pricingSnapshot?.total || 0);
    const shares = allocateFareShares(total, plan.legs);
    const now = Date.now();
    const docs = plan.legs.map((leg, index) => {
      const legEnd = new Date(leg.scheduledAt.getTime() + leg.estimatedHours * 3_600_000);
      const expires = new Date(Math.max(now, legEnd.getTime()) + RELAY_TRACKING_TTL_MS);
      return {
        companyId: user.companyId,
        bookingId: String(parent._id),
        bookingNumber: parent.bookingNumber,
        branchId: parent.branchId,
        sequence: leg.sequence,
        legNumber: leg.legNumber,
        fromHubId: leg.fromHubId,
        fromHub: leg.fromHub,
        toHubId: leg.toHubId,
        toHub: leg.toHub,
        pickupAddress: leg.pickupAddress,
        dropoffAddress: leg.dropoffAddress,
        scheduledAt: leg.scheduledAt,
        estimatedHours: leg.estimatedHours,
        estimatedKm: leg.estimatedKm,
        status: 'Scheduled',
        statusVersion: 0,
        fareShare: shares[index],
        currency: parent.currency || 'INR',
        ...this.newLegQrTokens(parent.bookingNumber, leg.legNumber),
        trackingTokenExpiresAt: expires,
        settlement: {
          customerFareShare: shares[index],
          driverPayable: 0,
          status: 'pending',
        },
        escalation: { status: 'none' },
        escalations: [],
        notes: leg.notes,
        history: [
          {
            at: new Date(),
            type: 'created',
            actorId: user.sub,
            message: `Leg ${leg.legNumber} planned`,
          },
        ],
      };
    });

    try {
      await this.relayLegs.insertMany(docs);
      await this.bookings.updateOne(
        { _id: parent._id, companyId: user.companyId },
        {
          $set: {
            isRelay: true,
            relay: {
              legCount: plan.legs.length,
              hubIds: plan.hubIds,
              transferBufferMinutes: plan.transferBufferMinutes ?? dto.handoffBufferMinutes ?? 30,
              totalEstimatedKm: plan.totalKm,
              totalEstimatedHours: plan.totalHours,
              firstDepartureAt: plan.firstStart,
              finalArrivalAt: plan.lastEnd,
              summary: {
                totalLegs: plan.legs.length,
                currentLegs: plan.legs.length,
                scheduled: plan.legs.length,
                assigned: 0,
                inProgress: 0,
                completed: 0,
                escalated: 0,
                failed: 0,
                cancelled: 0,
                replaced: 0,
              },
            },
          },
        },
      );
    } catch (err) {
      await this.relayLegs.deleteMany({ bookingId: String(parent._id), companyId: user.companyId }).catch(() => undefined);
      await this.bookings.deleteOne({ _id: parent._id, companyId: user.companyId }).catch(() => undefined);
      throw err;
    }

    const legs: any[] = await this.relayLegs
      .find({ companyId: user.companyId, bookingId: String(parent._id) })
      .sort({ sequence: 1, legNumber: 1 })
      .lean();
    const booking: any = await this.bookings.findOne({ _id: parent._id, companyId: user.companyId }).lean();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: parent.branchId,
      actorId: user.sub,
      action: 'relay.journey_created',
      entity: 'booking',
      entityId: String(parent._id),
      after: {
        bookingNumber: parent.bookingNumber,
        legCount: legs.length,
        total,
        hubIds: plan.hubIds,
      },
    });
    return {
      success: true,
      booking,
      relay: booking?.relay || null,
      legs: await this.viewLegs(user.companyId, legs, {
        includeSecrets: true,
        includeTracking: true,
      }),
    };
  }

  async listRelayBookings(user: AuthUser, q: any = {}) {
    const page = Math.max(1, parseInt(q.page ?? '1', 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit ?? '20', 10) || 20));
    const filter: any = { companyId: user.companyId, isRelay: true };
    if (q.status) filter.status = String(q.status);
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = String(q.branchId);
    } else {
      applyBranchFence(filter, user);
    }
    if (q.search) {
      const rx = new RegExp(String(q.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 80), 'i');
      filter.bookingNumber = rx;
    }
    const [rows, total] = await Promise.all([
      this.bookings.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.bookings.countDocuments(filter),
    ]);
    const bookingIds = rows.map((row: any) => String(row._id));
    const legs: any[] = bookingIds.length
      ? await this.relayLegs
          .find({ companyId: user.companyId, bookingId: { $in: bookingIds } })
          .sort({ sequence: 1, legNumber: 1 })
          .lean()
      : [];
    const customerIds = [...new Set(rows.map((row: any) => row.customerId).filter(Boolean).map(String))];
    const customers: any[] = customerIds.length
      ? await this.customers
          .find({ companyId: user.companyId, _id: { $in: customerIds } })
          .select('name phone email')
          .lean()
      : [];
    const customerMap = new Map<string, any>(
      (customers as any[]).map((customer: any) => [String(customer._id), customer]),
    );
    const includeSecrets =
      this.hasPermission(user, 'bookings.edit') ||
      this.hasPermission(user, 'drivers.assign') ||
      this.hasPermission(user, 'inspection.manage');
    const data = [];
    for (const row of rows) {
      const rowLegs = legs.filter((leg: any) => String(leg.bookingId) === String(row._id));
      data.push({
        ...row,
        customer: row.customerId ? customerMap.get(String(row.customerId)) || null : null,
        legs: await this.viewLegs(user.companyId, rowLegs, {
          includeSecrets,
          includeTracking: includeSecrets,
        }),
      });
    }
    return {
      success: true,
      data,
      meta: { total, page, limit, pages: Math.ceil(total / limit) || 1 },
    };
  }

  async getRelayBooking(user: AuthUser, bookingId: string) {
    const parent = await this.findParentOrThrow(user, bookingId);
    const legs: any[] = await this.relayLegs
      .find({ companyId: user.companyId, bookingId: String(parent._id) })
      .sort({ sequence: 1, legNumber: 1 })
      .lean();
    const includeSecrets =
      this.hasPermission(user, 'bookings.edit') ||
      this.hasPermission(user, 'drivers.assign') ||
      this.hasPermission(user, 'inspection.manage');
    return {
      success: true,
      booking: parent,
      legs: await this.viewLegs(user.companyId, legs, {
        includeSecrets,
        includeTracking: includeSecrets,
      }),
    };
  }

  async issueLegTrackingToken(user: AuthUser, legId: string) {
    this.requireStaff(user, ['bookings.edit', 'drivers.assign']);
    const { leg } = await this.findLegOrThrow(user, legId);
    const legEnd = new Date(new Date(leg.scheduledAt).getTime() + Number(leg.estimatedHours || 4) * 3_600_000);
    const expiresAt = new Date(Math.max(Date.now(), legEnd.getTime()) + RELAY_TRACKING_TTL_MS);
    await this.relayLegs.updateOne(
      { _id: leg._id, companyId: user.companyId },
      { $set: { trackingTokenExpiresAt: expiresAt } },
    );
    const tracking = this.trackingTokenFor({ ...leg.toObject(), trackingTokenExpiresAt: expiresAt });
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: leg.branchId,
      actorId: user.sub,
      action: 'relay.tracking_token_issued',
      entity: 'relay_leg',
      entityId: String(leg._id),
      after: { expiresAt },
    });
    return { success: true, legId: String(leg._id), ...tracking };
  }

  // ---- Leg dispatch ----

  async assignLeg(user: AuthUser, legId: string, dto: AssignRelayLegDto) {
    this.requireStaff(user, ['drivers.assign', 'bookings.edit']);
    const { leg, parent } = await this.findLegOrThrow(user, legId);
    if (['Completed', 'Cancelled', 'Replaced', 'Refunded', 'No Show'].includes(String(parent.status))) {
      throw new BadRequestException('Relay journey is closed');
    }
    if (['Completed', 'Cancelled', 'Replaced', 'Failed', 'No Show'].includes(String(leg.status))) {
      throw new BadRequestException(`Leg ${leg.legNumber} is ${leg.status} and cannot be assigned`);
    }
    const targetVehicleId = dto.vehicleId !== undefined ? dto.vehicleId : leg.vehicleId;
    const targetDriverId = dto.driverId !== undefined ? dto.driverId : leg.driverId;
    if (!targetVehicleId && !targetDriverId) {
      throw new BadRequestException('Select a vehicle and driver for this leg');
    }
    if (targetVehicleId && !isValidObjectId(targetVehicleId)) throw new NotFoundException('Vehicle not found');
    if (targetDriverId && !isValidObjectId(targetDriverId)) throw new NotFoundException('Driver not found');
    const [vehicle, driver] = await Promise.all([
      targetVehicleId
        ? this.vehicles.findOne({ _id: targetVehicleId, companyId: user.companyId }).lean()
        : null,
      targetDriverId
        ? this.drivers.findOne({ _id: targetDriverId, companyId: user.companyId }).lean()
        : null,
    ]);
    if (targetVehicleId && !vehicle) throw new NotFoundException('Vehicle not found');
    if (targetDriverId && !driver) throw new NotFoundException('Driver not found');
    if (vehicle?.branchId) assertResourceBranch(user, vehicle.branchId);
    if (driver) {
      const driverBranches = [driver.branchId, ...(driver.branchIds || [])].filter(Boolean).map(String);
      if (
        !user.allBranches &&
        driverBranches.length > 0 &&
        !driverBranches.some((branchId) => (user.branchIds || []).includes(branchId))
      ) {
        throw new ForbiddenException('Driver branch access denied');
      }
    }
    if (vehicle) await this.compliance.assertVehicleDispatchable(user.companyId, vehicle);
    if (driver && vehicle) this.compliance.assertDriverEligible(vehicle.assetClass || parent.assetClass || 'car', driver);

    const start = new Date(leg.scheduledAt);
    const end = new Date(start.getTime() + Math.max(1, Number(leg.estimatedHours || 4)) * 3_600_000);
    const availability = await this.bookingsService.checkAvailability(
      user.companyId,
      targetVehicleId || undefined,
      targetDriverId || undefined,
      start,
      String(leg._id),
      Number(leg.estimatedHours || 4),
      undefined,
      user,
    );
    const conflicts: any[] = [...(availability.conflicts || [])];
    if (targetVehicleId || targetDriverId) {
      const or: any[] = [];
      if (targetVehicleId) or.push({ vehicleId: String(targetVehicleId) });
      if (targetDriverId) or.push({ driverId: String(targetDriverId) });
      const near = await this.relayLegs
        .find({
          companyId: user.companyId,
          _id: { $ne: leg._id },
          status: { $in: ACTIVE_LEG_STATUSES },
          $or: or,
          scheduledAt: {
            $gte: new Date(start.getTime() - 72 * 3_600_000),
            $lt: end,
          },
        })
        .select('_id bookingNumber legNumber vehicleId driverId scheduledAt estimatedHours status')
        .lean();
      for (const other of near as any[]) {
        const otherStart = new Date(other.scheduledAt);
        const otherEnd = new Date(otherStart.getTime() + Math.max(1, Number(other.estimatedHours || 4)) * 3_600_000);
        if (otherStart.getTime() >= end.getTime() || otherEnd.getTime() <= start.getTime()) continue;
        if (targetVehicleId && String(other.vehicleId) === String(targetVehicleId)) {
          conflicts.push({
            resource: 'vehicle',
            vehicleId: String(targetVehicleId),
            legId: String(other._id),
            message: `Vehicle already assigned to relay leg ${other.bookingNumber} L${other.legNumber}`,
          });
        }
        if (targetDriverId && String(other.driverId) === String(targetDriverId)) {
          conflicts.push({
            resource: 'driver',
            driverId: String(targetDriverId),
            legId: String(other._id),
            message: `Driver already assigned to relay leg ${other.bookingNumber} L${other.legNumber}`,
          });
        }
      }
    }
    if (conflicts.length > 0) {
      if (!dto.force) {
        throw new BadRequestException({ message: 'Availability conflict', conflicts });
      }
      if (!this.hasPermission(user, 'bookings.confirm')) {
        throw new ForbiddenException('Overriding availability conflicts requires booking confirmation permission');
      }
    }

    const previousVehicleId = leg.vehicleId ? String(leg.vehicleId) : undefined;
    const previousDriverId = leg.driverId ? String(leg.driverId) : undefined;
    if (previousVehicleId && previousVehicleId !== String(targetVehicleId || '')) {
      await this.allocations.release('relay_leg', String(leg._id));
    }
    if (previousDriverId && previousDriverId !== String(targetDriverId || '')) {
      await this.releaseDriverIfIdle(user.companyId, previousDriverId, String(leg._id));
    }

    let nextStatus = String(leg.status);
    if (targetVehicleId && targetDriverId && ['Scheduled', 'Escalated'].includes(nextStatus)) {
      nextStatus = 'Driver Assigned';
    }
    if (nextStatus === 'Driver Assigned' && (!targetVehicleId || !targetDriverId)) {
      nextStatus = 'Scheduled';
    }
    const expected = Number(leg.statusVersion ?? 0);
    const updated: any = await this.relayLegs.findOneAndUpdate(
      { _id: leg._id, companyId: user.companyId, statusVersion: expected },
      {
        $set: {
          vehicleId: targetVehicleId ? String(targetVehicleId) : undefined,
          driverId: targetDriverId ? String(targetDriverId) : undefined,
          status: nextStatus,
          statusVersion: expected + 1,
        },
        $push: {
          history: {
            at: new Date(),
            type: 'assigned',
            actorId: user.sub,
            message: `Assigned leg ${leg.legNumber}`,
            vehicleId: targetVehicleId || null,
            driverId: targetDriverId || null,
            override: conflicts.length > 0,
          },
        },
      },
      { new: true },
    );
    if (!updated) throw new ConflictException('Relay leg changed while you were acting on it. Refresh and try again.');

    if (targetVehicleId) {
      await this.allocations.reserve({
        companyId: user.companyId,
        branchId: parent.branchId,
        assetId: String(targetVehicleId),
        source: 'relay_leg',
        sourceId: String(leg._id),
        startAt: start,
        endAt: end,
        metadata: {
          status: nextStatus,
          bookingId: String(parent._id),
          bookingNumber: parent.bookingNumber,
          legNumber: leg.legNumber,
        },
      });
    }
    if (targetDriverId) {
      await this.drivers.updateOne(
        { _id: targetDriverId, companyId: user.companyId, status: 'Available' },
        { $set: { status: 'Assigned', availability: false } },
      );
    }

    this.events.publish('relay.leg_assigned', user.companyId, {
      bookingId: String(parent._id),
      bookingNumber: parent.bookingNumber,
      branchId: parent.branchId,
      customerId: parent.customerId,
      legId: String(updated._id),
      legNumber: updated.legNumber,
      vehicleId: updated.vehicleId,
      driverId: updated.driverId,
      summary: `Relay leg ${updated.legNumber} of ${parent.bookingNumber} assigned`,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: parent.branchId,
      actorId: user.sub,
      action: 'relay.leg_assigned',
      entity: 'relay_leg',
      entityId: String(updated._id),
      before: { vehicleId: previousVehicleId, driverId: previousDriverId, status: leg.status },
      after: {
        vehicleId: updated.vehicleId,
        driverId: updated.driverId,
        status: updated.status,
        override: conflicts.length > 0,
      },
    });
    const booking = await this.rollupParent(user, parent);
    return {
      success: true,
      leg: await this.singleLegView(user.companyId, updated._id),
      booking,
    };
  }

  async singleLegView(companyId: string, legId: any, opts: any = {}) {
    const leg: any = await this.relayLegs.findOne({ _id: legId, companyId }).lean();
    if (!leg) return null;
    const [view] = await this.viewLegs(companyId, [leg], {
      includeSecrets: true,
      includeTracking: true,
      ...opts,
    });
    return view;
  }

  async transitionLeg(user: AuthUser, legId: string, dto: TransitionRelayLegDto) {
    return this.applyLegTransition(user, legId, dto.to, {
      reason: dto.reason,
      note: dto.note,
    });
  }

  async escalateLeg(user: AuthUser, legId: string, dto: EscalateRelayLegDto) {
    if (!dto.reason || !String(dto.reason).trim()) throw new BadRequestException('An escalation reason is required');
    return this.applyLegTransition(user, legId, 'Escalated', {
      reason: dto.reason,
      note: dto.note,
      category: dto.category || 'operations',
    });
  }

  private async applyLegTransition(
    user: AuthUser,
    legId: string,
    to: string,
    opts: { reason?: string; note?: string; category?: string } = {},
  ) {
    const { leg, parent } = await this.findLegOrThrow(user, legId);
    await this.assertLegOperator(user, leg);
    if (to === 'Driver Assigned') {
      throw new BadRequestException('Use the leg assignment action to assign a vehicle and driver');
    }
    if (to === 'Replaced') {
      throw new BadRequestException('Use the replace-leg action to rebook a failed or escalated leg');
    }
    if (!canTransitionRelayLeg(String(leg.status), String(to))) {
      throw new BadRequestException(`Invalid relay leg transition ${leg.status} -> ${to}`);
    }
    const now = new Date();
    const setPatch: Record<string, any> = { status: to, statusVersion: Number(leg.statusVersion ?? 0) + 1 };
    const pushPatch: Record<string, any> = {};
    const historyEntry: any = {
      at: now,
      type: `transition:${to}`,
      actorId: user.sub,
      message: opts.reason || opts.note || `Leg moved to ${to}`,
    };
    let releaseAssets = false;
    let eventKey: string | null = null;
    const eventPayload: Record<string, any> = {
      bookingId: String(parent._id),
      bookingNumber: parent.bookingNumber,
      branchId: parent.branchId,
      customerId: parent.customerId,
      legId: String(leg._id),
      legNumber: leg.legNumber,
      driverId: leg.driverId,
      vehicleId: leg.vehicleId,
    };

    if (to === 'Escalated') {
      const reason = String(opts.reason || '').trim();
      if (!reason) throw new BadRequestException('An escalation reason is required');
      const escalation = {
        status: 'open',
        reason,
        category: opts.category || 'operations',
        openedAt: now,
        openedBy: user.sub,
        note: opts.note || undefined,
      };
      setPatch.escalation = escalation;
      pushPatch.escalations = escalation;
      pushPatch.history = { ...historyEntry, category: escalation.category };
      eventKey = 'relay.leg_escalated';
    } else if (to === 'Failed') {
      setPatch['settlement.status'] = 'failed';
      setPatch.escalation = {
        ...(leg.escalation || {}),
        status: 'failed',
        resolvedAt: now,
        resolution: opts.reason || opts.note || 'Leg failed',
      };
      releaseAssets = true;
      eventKey = 'relay.leg_escalated';
      pushPatch.history = historyEntry;
    } else if (to === 'Cancelled') {
      setPatch['settlement.status'] = 'cancelled';
      if (opts.reason) setPatch['escalation.resolution'] = opts.reason;
      releaseAssets = true;
      pushPatch.history = historyEntry;
    } else if (to === 'No Show') {
      setPatch['settlement.status'] = 'no_show';
      releaseAssets = true;
      pushPatch.history = historyEntry;
    } else if (to === 'In Progress') {
      if (!leg.pickupVerifiedAt) {
        throw new BadRequestException('Verify the leg pickup QR handover before starting this leg');
      }
      setPatch.startedAt = now;
      if (leg.status === 'Escalated' && leg.escalation?.status === 'open') {
        setPatch.escalation = {
          ...leg.escalation,
          status: 'resolved',
          resolvedAt: now,
          resolution: opts.note || opts.reason || 'Leg resumed',
        };
      }
      pushPatch.history = historyEntry;
      eventKey = 'relay.leg_started';
    } else if (to === 'Completed') {
      if (!leg.dropoffVerifiedAt) {
        throw new BadRequestException('Verify the leg dropoff QR handover before completing this leg');
      }
      const driver: any = leg.driverId
        ? await this.drivers
            .findOne({ _id: leg.driverId, companyId: user.companyId })
            .select('hourlyRate')
            .lean()
        : null;
      const driverPayable = round2(
        Math.max(0, Number(driver?.hourlyRate || 0)) * Math.max(0, Number(leg.estimatedHours || 0)),
      );
      setPatch.settlement = {
        customerFareShare: Number(leg.fareShare || 0),
        driverPayable,
        status: 'payable',
      };
      setPatch.completedAt = now;
      if (leg.escalation?.status === 'open') {
        setPatch.escalation = {
          ...leg.escalation,
          status: 'resolved',
          resolvedAt: now,
          resolution: opts.note || 'Leg completed',
        };
      }
      releaseAssets = true;
      eventKey = 'relay.leg_completed';
      pushPatch.history = historyEntry;
    } else {
      pushPatch.history = historyEntry;
    }

    const update: any = { $set: setPatch };
    if (Object.keys(pushPatch).length) update.$push = pushPatch;
    const updated: any = await this.relayLegs.findOneAndUpdate(
      { _id: leg._id, companyId: user.companyId, statusVersion: Number(leg.statusVersion ?? 0) },
      update,
      { new: true },
    );
    if (!updated) throw new ConflictException('Relay leg changed while you were acting on it. Refresh and try again.');

    if (releaseAssets) {
      await this.allocations.release('relay_leg', String(leg._id));
      if (leg.driverId) await this.releaseDriverIfIdle(user.companyId, String(leg.driverId), String(leg._id));
    }
    if (eventKey) {
      this.events.publish(eventKey, user.companyId, {
        ...eventPayload,
        status: to,
        reason: opts.reason,
        summary:
          eventKey === 'relay.leg_escalated'
            ? `Relay leg ${leg.legNumber} escalated`
            : eventKey === 'relay.leg_started'
              ? `Relay leg ${leg.legNumber} started`
              : `Relay leg ${leg.legNumber} completed`,
      });
    }
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: parent.branchId,
      actorId: user.sub,
      action: to === 'Escalated' ? 'relay.leg_escalated' : 'relay.leg_transition',
      entity: 'relay_leg',
      entityId: String(updated._id),
      before: { status: leg.status },
      after: { status: to, reason: opts.reason, category: opts.category, source: 'relay' },
    });
    const booking = await this.rollupParent(user, parent);
    return {
      success: true,
      leg: await this.singleLegView(user.companyId, updated._id),
      booking,
    };
  }

  async verifyLegQr(user: AuthUser, legId: string, dto: VerifyRelayQrDto) {
    const { leg, parent } = await this.findLegOrThrow(user, legId);
    await this.assertLegOperator(user, leg);
    if (RELAY_LEG_TERMINAL.includes(String(leg.status)) && leg.status !== 'Completed') {
      throw new BadRequestException(`Leg ${leg.legNumber} is ${leg.status}`);
    }
    const expected = dto.type === 'pickup' ? leg.pickupQrToken : leg.dropoffQrToken;
    const provided = String(dto.token || '');
    if (!expected || expected !== provided) {
      throw new BadRequestException(`Invalid ${dto.type} QR token for leg ${leg.legNumber}`);
    }
    const already = dto.type === 'pickup' ? leg.pickupVerifiedAt : leg.dropoffVerifiedAt;
    if (already) {
      return {
        success: true,
        alreadyVerified: true,
        leg: await this.singleLegView(user.companyId, leg._id),
      };
    }
    const now = new Date();
    const handover = { ...(leg.handover || {}) };
    handover[dto.type] = {
      verifiedAt: now,
      verifiedBy: user.sub,
      method: 'qr',
      note: dto.note ? String(dto.note).slice(0, 500) : undefined,
    };
    const field = dto.type === 'pickup' ? 'pickupVerifiedAt' : 'dropoffVerifiedAt';
    const updated: any = await this.relayLegs.findOneAndUpdate(
      { _id: leg._id, companyId: user.companyId },
      {
        $set: { [field]: now, handover },
        $push: {
          history: {
            at: now,
            type: `qr:${dto.type}`,
            actorId: user.sub,
            message: `Verified ${dto.type} QR for leg ${leg.legNumber}`,
          },
        },
      },
      { new: true },
    );
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: parent.branchId,
      actorId: user.sub,
      action: 'relay.leg_qr_verified',
      entity: 'relay_leg',
      entityId: String(leg._id),
      after: { type: dto.type, legNumber: leg.legNumber, bookingNumber: parent.bookingNumber },
    });
    return { success: true, leg: await this.singleLegView(user.companyId, updated._id) };
  }

  async replaceLeg(user: AuthUser, legId: string, dto: ReplaceRelayLegDto) {
    this.requireStaff(user, ['bookings.edit', 'drivers.assign']);
    if (!dto.reason || !String(dto.reason).trim()) throw new BadRequestException('A replacement reason is required');
    const { leg, parent } = await this.findLegOrThrow(user, legId);
    if (['Completed', 'Cancelled', 'Refunded', 'No Show'].includes(String(parent.status))) {
      throw new BadRequestException('Relay journey is closed');
    }
    if (!['Escalated', 'Failed', 'Cancelled', 'No Show'].includes(String(leg.status))) {
      throw new BadRequestException(
        `Leg ${leg.legNumber} is ${leg.status}. Escalate, fail or cancel the leg before replacing it.`,
      );
    }
    const existing: any[] = await this.relayLegs
      .find({ companyId: user.companyId, bookingId: String(parent._id) })
      .select('legNumber sequence')
      .lean();
    const nextLegNumber = existing.reduce((max, row) => Math.max(max, Number(row.legNumber || 0)), 0) + 1;
    const scheduledAt = new Date(dto.scheduledAt || leg.scheduledAt);
    if (Number.isNaN(scheduledAt.getTime())) throw new BadRequestException('Invalid replacement scheduledAt');
    const estimatedHours = Math.max(0.25, Math.min(72, Number(dto.estimatedHours ?? leg.estimatedHours ?? 4)));
    const estimatedKm = Math.max(0, Number(dto.estimatedKm ?? leg.estimatedKm ?? 0));
    const now = new Date();
    const legEnd = new Date(scheduledAt.getTime() + estimatedHours * 3_600_000);
    const expires = new Date(Math.max(now.getTime(), legEnd.getTime()) + RELAY_TRACKING_TTL_MS);
    const replacement: any = await this.relayLegs.create({
      companyId: user.companyId,
      bookingId: String(parent._id),
      bookingNumber: parent.bookingNumber,
      branchId: parent.branchId,
      sequence: leg.sequence,
      legNumber: nextLegNumber,
      fromHubId: leg.fromHubId,
      fromHub: leg.fromHub,
      toHubId: leg.toHubId,
      toHub: leg.toHub,
      pickupAddress: dto.pickupAddress ? String(dto.pickupAddress).trim() : leg.pickupAddress,
      dropoffAddress: dto.dropoffAddress ? String(dto.dropoffAddress).trim() : leg.dropoffAddress,
      scheduledAt,
      estimatedHours,
      estimatedKm,
      status: 'Scheduled',
      statusVersion: 0,
      fareShare: Number(leg.fareShare || 0),
      currency: leg.currency || parent.currency || 'INR',
      ...this.newLegQrTokens(parent.bookingNumber, nextLegNumber),
      trackingTokenExpiresAt: expires,
      settlement: {
        customerFareShare: Number(leg.fareShare || 0),
        driverPayable: 0,
        status: 'pending',
      },
      escalation: { status: 'none' },
      escalations: [],
      replacedLegId: String(leg._id),
      replacesLegNumber: leg.legNumber,
      replacementReason: String(dto.reason).slice(0, 1000),
      notes: dto.notes ? String(dto.notes).slice(0, 500) : leg.notes,
      history: [
        {
          at: now,
          type: 'replacement_created',
          actorId: user.sub,
          message: `Replacement for leg ${leg.legNumber}: ${String(dto.reason).slice(0, 300)}`,
        },
      ],
    });

    const previousStatus = leg.status;
    await this.relayLegs.updateOne(
      { _id: leg._id, companyId: user.companyId },
      {
        $set: {
          status: 'Replaced',
          statusVersion: Number(leg.statusVersion ?? 0) + 1,
          replacedByLegId: String(replacement._id),
          'settlement.status': 'cancelled',
          escalation: {
            ...(leg.escalation || {}),
            status: 'resolved',
            resolvedAt: now,
            resolution: `Replaced by leg ${nextLegNumber}`,
            replacementLegId: String(replacement._id),
          },
        },
        $push: {
          history: {
            at: now,
            type: 'replaced',
            actorId: user.sub,
            message: `Replaced by leg ${nextLegNumber}`,
            replacementLegId: String(replacement._id),
          },
        },
      },
    );
    await this.allocations.release('relay_leg', String(leg._id));
    if (leg.driverId) await this.releaseDriverIfIdle(user.companyId, String(leg.driverId), String(leg._id));

    this.events.publish('relay.leg_replaced', user.companyId, {
      bookingId: String(parent._id),
      bookingNumber: parent.bookingNumber,
      branchId: parent.branchId,
      customerId: parent.customerId,
      legId: String(leg._id),
      legNumber: leg.legNumber,
      replacementLegId: String(replacement._id),
      replacementLegNumber: nextLegNumber,
      summary: `Relay leg ${leg.legNumber} of ${parent.bookingNumber} replaced by leg ${nextLegNumber}`,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: parent.branchId,
      actorId: user.sub,
      action: 'relay.leg_replaced',
      entity: 'relay_leg',
      entityId: String(leg._id),
      before: { status: previousStatus, legNumber: leg.legNumber },
      after: {
        status: 'Replaced',
        replacementLegId: String(replacement._id),
        replacementLegNumber: nextLegNumber,
        reason: dto.reason,
      },
    });
    const booking = await this.rollupParent(user, parent);
    return {
      success: true,
      leg: await this.singleLegView(user.companyId, replacement._id),
      replacedLeg: await this.singleLegView(user.companyId, leg._id),
      booking,
    };
  }

  async cancelJourney(user: AuthUser, bookingId: string, dto: CancelRelayJourneyDto = {}) {
    this.requireStaff(user, ['bookings.cancel', 'bookings.edit']);
    const parent = await this.findParentOrThrow(user, bookingId);
    if (['Completed', 'Cancelled', 'Refunded', 'No Show'].includes(String(parent.status))) {
      throw new BadRequestException(`Relay journey is already ${parent.status}`);
    }
    const reason = dto.reason ? String(dto.reason).slice(0, 1000) : 'Relay journey cancelled';
    const updatedParent: any = await this.state.transition(parent, 'Cancelled', {
      actorId: user.sub,
      actorRole: user.role,
      reason,
      source: 'relay',
    });
    const now = new Date();
    const activeLegs: any[] = await this.relayLegs
      .find({
        companyId: user.companyId,
        bookingId: String(parent._id),
        status: { $in: [...ACTIVE_LEG_STATUSES, 'No Show'] },
      })
      .lean();
    for (const leg of activeLegs) {
      await this.relayLegs.updateOne(
        { _id: leg._id, companyId: user.companyId },
        {
          $set: {
            status: 'Cancelled',
            statusVersion: Number(leg.statusVersion ?? 0) + 1,
            'settlement.status': 'cancelled',
          },
          $push: {
            history: {
              at: now,
              type: 'journey_cancelled',
              actorId: user.sub,
              message: reason,
            },
          },
        },
      );
      await this.allocations.release('relay_leg', String(leg._id));
      if (leg.driverId) await this.releaseDriverIfIdle(user.companyId, String(leg.driverId), String(leg._id));
    }
    this.events.publish('relay.journey_cancelled', user.companyId, {
      bookingId: String(parent._id),
      bookingNumber: parent.bookingNumber,
      branchId: parent.branchId,
      customerId: parent.customerId,
      reason,
      summary: `Relay journey ${parent.bookingNumber} cancelled`,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: parent.branchId,
      actorId: user.sub,
      action: 'relay.journey_cancelled',
      entity: 'booking',
      entityId: String(parent._id),
      before: { status: parent.status },
      after: { status: 'Cancelled', reason, cancelledLegs: activeLegs.length },
    });
    const legs: any[] = await this.relayLegs
      .find({ companyId: user.companyId, bookingId: String(parent._id) })
      .sort({ sequence: 1, legNumber: 1 })
      .lean();
    return {
      success: true,
      booking: updatedParent,
      legs: await this.viewLegs(user.companyId, legs, {
        includeSecrets: true,
        includeTracking: true,
      }),
    };
  }

  async settleLeg(user: AuthUser, legId: string, dto: SettleRelayLegDto = {}) {
    this.requireStaff(user, ['finance.manage', 'driver.payroll']);
    const { leg, parent } = await this.findLegOrThrow(user, legId);
    if (leg.status !== 'Completed') {
      throw new BadRequestException('Only completed legs can be settled');
    }
    if (leg.settlement?.status === 'settled') {
      return { success: true, alreadySettled: true, leg: await this.singleLegView(user.companyId, leg._id) };
    }
    const driverPayable =
      dto.driverPayable !== undefined
        ? round2(Math.max(0, Number(dto.driverPayable)))
        : round2(Math.max(0, Number(leg.settlement?.driverPayable || 0)));
    const now = new Date();
    const updated: any = await this.relayLegs.findOneAndUpdate(
      { _id: leg._id, companyId: user.companyId },
      {
        $set: {
          'settlement.status': 'settled',
          'settlement.driverPayable': driverPayable,
          'settlement.settledAt': now,
          'settlement.settledBy': user.sub,
          'settlement.note': dto.note ? String(dto.note).slice(0, 1000) : undefined,
        },
        $push: {
          history: {
            at: now,
            type: 'settled',
            actorId: user.sub,
            message: `Leg settlement marked settled (${driverPayable})`,
          },
        },
      },
      { new: true },
    );
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: parent.branchId,
      actorId: user.sub,
      action: 'relay.leg_settled',
      entity: 'relay_leg',
      entityId: String(leg._id),
      before: { status: leg.settlement?.status, driverPayable: leg.settlement?.driverPayable },
      after: { status: 'settled', driverPayable },
    });
    return { success: true, leg: await this.singleLegView(user.companyId, updated._id) };
  }

  private async releaseDriverIfIdle(companyId: string, driverId: string, excludeLegId?: string) {
    const activeRelayFilter: any = {
      companyId,
      driverId: String(driverId),
      status: { $in: ACTIVE_LEG_STATUSES },
    };
    if (excludeLegId) activeRelayFilter._id = { $ne: excludeLegId };
    const activeLeg = await this.relayLegs.countDocuments(activeRelayFilter);
    if (activeLeg > 0) return;
    const activeBooking = await this.bookings.countDocuments({
      companyId,
      driverId: String(driverId),
      status: { $in: ['Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'] },
    });
    if (activeBooking > 0) return;
    await this.drivers.updateOne(
      {
        _id: driverId,
        companyId,
        status: { $in: ['Assigned', 'On Duty', 'On Trip'] },
      },
      { $set: { status: 'Available', availability: true } },
    );
  }

  private async rollupParent(actor: AuthUser | null, parent: any) {
    const legs: any[] = await this.relayLegs
      .find({ companyId: parent.companyId, bookingId: String(parent._id) })
      .sort({ sequence: 1, legNumber: 1 })
      .lean();
    const latestBySequence = new Map<number, any>();
    for (const leg of legs) latestBySequence.set(Number(leg.sequence), leg);
    const latest = [...latestBySequence.values()];
    const countStatus = (statuses: string[]) =>
      latest.filter((leg) => statuses.includes(String(leg.status))).length;
    const summary = {
      totalLegs: legs.length,
      currentLegs: latest.length,
      scheduled: countStatus(['Scheduled']),
      assigned: countStatus(['Driver Assigned', 'Driver Accepted', 'Driver Arrived']),
      inProgress: countStatus(['In Progress']),
      completed: countStatus(['Completed']),
      escalated: countStatus(['Escalated']),
      failed: countStatus(['Failed']),
      cancelled: countStatus(['Cancelled']),
      replaced: legs.filter((leg) => leg.status === 'Replaced').length,
    };
    await this.bookings.updateOne(
      { _id: parent._id, companyId: parent.companyId },
      { $set: { 'relay.summary': summary } },
    );
    const fresh: any = await this.bookings
      .findOne({ _id: parent._id, companyId: parent.companyId })
      .lean();
    if (!fresh || ['Completed', 'Cancelled', 'Refunded', 'No Show'].includes(String(fresh.status))) {
      return fresh;
    }
    const statuses = latest.map((leg) => String(leg.status));
    let target: string | null = null;
    if (latest.length > 0 && latest.every((leg) => leg.status === 'Completed')) {
      target = 'Completed';
    } else if (statuses.includes('In Progress')) {
      target = 'Ride In Progress';
    } else if (statuses.includes('Driver Arrived')) {
      target = 'Driver Arrived';
    } else if (statuses.includes('Driver Accepted')) {
      target = 'Driver Accepted';
    } else if (statuses.includes('Driver Assigned')) {
      target = 'Driver Assigned';
    }
    if (target && target !== fresh.status) {
      try {
        await this.state.transition(fresh, target, {
          actorId: actor?.sub,
          actorRole: actor?.role,
          reason: 'Relay leg rollup',
          source: 'relay',
          allowInvalidTransition: true,
        });
        if (target === 'Completed') {
          this.events.publish('relay.journey_completed', fresh.companyId, {
            bookingId: String(fresh._id),
            bookingNumber: fresh.bookingNumber,
            branchId: fresh.branchId,
            customerId: fresh.customerId,
            summary: `Relay journey ${fresh.bookingNumber} completed`,
          });
        }
        await this.bookings.updateOne(
          { _id: fresh._id, companyId: fresh.companyId },
          { $unset: { 'relay.completionBlocked': 1 } },
        );
      } catch (err: any) {
        if (target === 'Completed') {
          this.logger.warn(
            `Relay ${fresh.bookingNumber} legs completed but parent completion is blocked: ${err?.message || err}`,
          );
          await this.bookings.updateOne(
            { _id: fresh._id, companyId: fresh.companyId },
            { $set: { 'relay.completionBlocked': String(err?.message || 'Completion blocked') } },
          );
        } else {
          throw err;
        }
      }
    }
    return this.bookings.findOne({ _id: parent._id, companyId: parent.companyId }).lean();
  }

  // ---- Customer portal and public tracking ----

  async customerRelayJourney(companyId: string, bookingId: string) {
    const booking: any = await this.bookings
      .findOne({ _id: bookingId, companyId, isRelay: true })
      .lean();
    if (!booking) throw new NotFoundException('Relay journey not found');
    const legs: any[] = await this.relayLegs
      .find({ companyId, bookingId: String(booking._id) })
      .sort({ sequence: 1, legNumber: 1 })
      .lean();
    return {
      success: true,
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      status: booking.status,
      relay: booking.relay || null,
      legs: await this.viewLegs(companyId, legs, {
        includeSecrets: true,
        includeTracking: true,
        clientSafe: true,
      }),
    };
  }

  async publicLegTracking(legId: string, token?: string) {
    const payload = verifyLegTrackingToken(token, this.secret());
    if (!payload || String(payload.legId) !== String(legId)) {
      throw new ForbiddenException('Tracking link is invalid or expired');
    }
    if (!isValidObjectId(legId)) throw new NotFoundException('Relay leg not found');
    const leg: any = await this.relayLegs
      .findOne({ _id: legId, companyId: payload.companyId, bookingId: payload.bookingId })
      .lean();
    if (!leg) throw new NotFoundException('Relay leg not found');
    const parent: any = await this.bookings
      .findOne({ _id: leg.bookingId, companyId: leg.companyId })
      .select('bookingNumber status trip scheduledAt customerId')
      .lean();
    const [vehicle, driver, position] = await Promise.all([
      leg.vehicleId
        ? this.vehicles
            .findOne({ _id: leg.vehicleId, companyId: leg.companyId })
            .select('registrationNumber make model categoryId')
            .lean()
        : null,
      leg.driverId
        ? this.drivers
            .findOne({ _id: leg.driverId, companyId: leg.companyId })
            .select('name phone rating')
            .lean()
        : null,
      leg.vehicleId
        ? this.positions
            .findOne({ companyId: leg.companyId, vehicleId: String(leg.vehicleId) })
            .sort({ at: -1 })
            .lean()
        : null,
    ]);
    const liveStatuses = ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'In Progress'];
    return {
      success: true,
      generatedAt: new Date().toISOString(),
      live: liveStatuses.includes(String(leg.status)) && Boolean(position),
      booking: parent
        ? {
            bookingNumber: parent.bookingNumber,
            status: parent.status,
            trip: parent.trip
              ? {
                  pickup: parent.trip.pickup,
                  drop: parent.trip.drop,
                  stops: parent.trip.stops || [],
                }
              : null,
          }
        : null,
      leg: {
        _id: String(leg._id),
        bookingId: String(leg.bookingId),
        legNumber: leg.legNumber,
        sequence: leg.sequence,
        status: leg.status,
        pickupAddress: leg.pickupAddress,
        dropoffAddress: leg.dropoffAddress,
        fromHub: leg.fromHub
          ? { name: leg.fromHub.name, code: leg.fromHub.code, city: leg.fromHub.city, address: leg.fromHub.address }
          : null,
        toHub: leg.toHub
          ? { name: leg.toHub.name, code: leg.toHub.code, city: leg.toHub.city, address: leg.toHub.address }
          : null,
        scheduledAt: leg.scheduledAt,
        estimatedHours: leg.estimatedHours,
        estimatedKm: leg.estimatedKm,
        pickupVerifiedAt: leg.pickupVerifiedAt || null,
        dropoffVerifiedAt: leg.dropoffVerifiedAt || null,
        replacedLegId: leg.replacedLegId || null,
        replacedByLegId: leg.replacedByLegId || null,
        replacesLegNumber: leg.replacesLegNumber || null,
        escalation: leg.escalation
          ? {
              status: leg.escalation.status,
              reason: leg.escalation.status === 'none' ? undefined : leg.escalation.reason,
              category: leg.escalation.status === 'none' ? undefined : leg.escalation.category,
              openedAt: leg.escalation.openedAt,
              resolvedAt: leg.escalation.resolvedAt,
            }
          : null,
        startedAt: leg.startedAt || null,
        completedAt: leg.completedAt || null,
      },
      vehicle: vehicle
        ? {
            registrationNumber: vehicle.registrationNumber,
            name: [vehicle.make, vehicle.model].filter(Boolean).join(' ') || vehicle.registrationNumber,
            categoryId: vehicle.categoryId,
          }
        : null,
      driver: driver
        ? { name: driver.name, phone: driver.phone, rating: driver.rating }
        : null,
      position: position
        ? {
            lat: position.lat,
            lng: position.lng,
            speedKph: position.speedKph || 0,
            ignition: Boolean(position.ignition),
            at: position.at,
            provider: position.provider,
          }
        : null,
      message: position
        ? 'Latest vehicle position for this relay leg.'
        : 'Live vehicle position is not available for this leg yet.',
    };
  }
}
