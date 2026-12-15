import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { EventsService } from '../events/events.service';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertResourceBranch, mergeOrFilter } from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { encryptValue } from '../common/security/field-encryption';
import {
  TelematicsAdapterService,
  normalizeCertFingerprint,
  normalizeTelematicsPayload,
} from './telematics-adapter.service';
import { Vehicle, VehicleDocument } from './schemas/vehicle.schema';
import { VehicleBlock, VehicleBlockDocument } from './schemas/vehicle-block.schema';
import { MaintenanceOrder, MaintenanceOrderDocument } from './schemas/maintenance-order.schema';
import { MaintenancePlan, MaintenancePlanDocument } from './schemas/maintenance-plan.schema';
import { FuelLog, FuelLogDocument } from './schemas/fuel-log.schema';
import { Tyre, TyreDocument, TYRE_POSITIONS, TYRE_STATUSES } from './schemas/tyre.schema';
import { VehicleIncident, VehicleIncidentDocument, INCIDENT_STATUSES, INCIDENT_TYPES } from './schemas/vehicle-incident.schema';
import { InsuranceClaim, InsuranceClaimDocument } from './schemas/insurance-claim.schema';
import { Vendor, VendorDocument } from './schemas/vendor.schema';
import { Part, PartDocument } from './schemas/part.schema';
import { PurchaseOrder, PurchaseOrderDocument } from './schemas/purchase-order.schema';
import { TelematicsPosition, TelematicsPositionDocument } from './schemas/telematics-position.schema';
import { TelematicsDevice, TelematicsDeviceDocument } from './schemas/telematics-device.schema';
import { TelematicsAlert, TelematicsAlertDocument } from './schemas/telematics-alert.schema';
import { Geofence, GeofenceDocument } from './schemas/geofence.schema';
import { TelematicsCommand, TelematicsCommandDocument } from './schemas/telematics-command.schema';
import { TelematicsRule, TelematicsRuleDocument } from './schemas/telematics-rule.schema';
import { Expense, ExpenseDocument } from '../finance/schemas/expense.schema';
import {
  InsuranceSettlement,
  InsuranceSettlementDocument,
} from '../finance/schemas/insurance-settlement.schema';
import { AssetAllocationService } from '../common/allocation/asset-allocation.service';

function num(value: any, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : fallback;
}

function dateOr(value: any, fallback?: Date) {
  if (!value) return fallback;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

@Injectable()
export class FleetOpsService implements OnModuleInit {
  constructor(
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(VehicleBlock.name) private blocks: Model<VehicleBlockDocument>,
    @InjectModel(MaintenanceOrder.name) private workOrders: Model<MaintenanceOrderDocument>,
    @InjectModel(MaintenancePlan.name) private plans: Model<MaintenancePlanDocument>,
    @InjectModel(FuelLog.name) private fuelLogs: Model<FuelLogDocument>,
    @InjectModel(Tyre.name) private tyres: Model<TyreDocument>,
    @InjectModel(VehicleIncident.name) private incidents: Model<VehicleIncidentDocument>,
    @InjectModel(InsuranceClaim.name) private claims: Model<InsuranceClaimDocument>,
    @InjectModel(Vendor.name) private vendors: Model<VendorDocument>,
    @InjectModel(Part.name) private parts: Model<PartDocument>,
    @InjectModel(PurchaseOrder.name) private purchaseOrders: Model<PurchaseOrderDocument>,
    @InjectModel(TelematicsPosition.name) private positions: Model<TelematicsPositionDocument>,
    @InjectModel(TelematicsDevice.name) private telematicsDevices: Model<TelematicsDeviceDocument>,
    @InjectModel(TelematicsAlert.name) private telematicsAlerts: Model<TelematicsAlertDocument>,
    @InjectModel(Geofence.name) private geofences: Model<GeofenceDocument>,
    @InjectModel(TelematicsCommand.name) private telematicsCommands: Model<TelematicsCommandDocument>,
    @InjectModel(TelematicsRule.name) private telematicsRules: Model<TelematicsRuleDocument>,
    @InjectModel(Expense.name) private expenses: Model<ExpenseDocument>,
    @InjectModel(InsuranceSettlement.name) private settlements: Model<InsuranceSettlementDocument>,
    private counters: CounterService,
    private auditLog: AuditLogService,
    private readonly allocations: AssetAllocationService,
    private readonly telematicsAdapter: TelematicsAdapterService,
    @Optional() private readonly events?: EventsService,
  ) {}

  onModuleInit() {
    this.telematicsAdapter.setIngestHandler(async (auth, records) => {
      let accepted = 0;
      if (auth.kind === 'tls') {
        const device = auth.device;
        const vehicle: any = await this.vehicles
          .findOne({ _id: device.vehicleId, companyId: device.companyId })
          .lean();
        if (!vehicle) throw new NotFoundException('Device vehicle not found');
        await this.telematicsDevices.updateOne(
          { _id: device._id, companyId: device.companyId },
          { $set: { lastSeenAt: new Date() } },
        );
        for (const record of records) {
          await this.persistTelemetry(
            device.companyId,
            vehicle,
            { ...record, provider: device.provider || 'oem_tls' },
            device,
          );
          accepted += 1;
        }
        return accepted;
      }
      for (const record of records) {
        await this.ingestDeviceTelematics({
          deviceId: auth.deviceId,
          token: auth.token,
          ...record,
        });
        accepted += 1;
      }
      return accepted;
    });
    this.telematicsAdapter.start();
  }

  private scope(filter: any, user: AuthUser, q: any = {}) {
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    return filter;
  }

  private async vehicle(user: AuthUser, vehicleId: string, write = false) {
    const vehicle: any = await this.vehicles.findOne({ _id: vehicleId, companyId: user.companyId }).lean();
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    assertResourceBranch(user, vehicle.branchId);
    return vehicle;
  }

  private async createBlock(
    user: AuthUser,
    vehicle: { _id: any; branchId?: string },
    startAt: any,
    endAt: any,
    type: string,
    reason: string,
  ) {
    const start = dateOr(startAt);
    const end = dateOr(endAt);
    if (!start || !end || end <= start) return null;
    const block = await this.blocks.create({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      vehicleId: String(vehicle._id),
      startAt: start,
      endAt: end,
      type,
      reason,
      createdBy: user.sub,
    });
    await this.allocations.reserve({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      assetId: String(vehicle._id),
      source: 'block',
      sourceId: String(block._id),
      startAt: start,
      endAt: end,
      metadata: { type, reason, blockId: String(block._id) },
    });
    return String(block._id);
  }

  private async removeBlock(user: AuthUser, blockId?: string) {
    if (!blockId) return;
    await this.blocks.deleteOne({ _id: blockId, companyId: user.companyId });
    await this.allocations.release('block', String(blockId));
  }

  private async postExpense(
    user: AuthUser,
    input: {
      vehicleId: string;
      branchId?: string;
      title: string;
      category: string;
      amount: number;
      date?: Date;
      vendorName?: string;
      invoiceRef?: string;
      notes?: string;
    },
  ) {
    const amount = num(input.amount);
    if (amount <= 0) return null;
    const vehicle: any = await this.vehicles.findOne({ _id: input.vehicleId, companyId: user.companyId }).lean();
    const expenseRef = await this.counters.next(`expense:${user.companyId}`, 'EXP-', 6);
    const expense = await this.expenses.create({
      companyId: user.companyId,
      branchId: input.branchId || vehicle?.branchId,
      expenseRef,
      vehicleId: input.vehicleId,
      vehiclePlate: vehicle
        ? `${vehicle.registrationNumber ?? ''} ${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim()
        : undefined,
      title: input.title,
      category: input.category,
      amount,
      paymentMode: 'cash',
      vendorName: input.vendorName,
      invoiceRef: input.invoiceRef,
      status: 'Approved',
      date: input.date ?? new Date(),
      notes: input.notes,
      loggedByStaff: user.name || user.email,
      createdBy: user.sub,
    });
    return String(expense._id);
  }

  private async removeExpense(user: AuthUser, expenseId?: string) {
    if (!expenseId) return;
    await this.expenses.deleteOne({ _id: expenseId, companyId: user.companyId });
  }

  private recalcPlan(plan: any) {
    plan.nextDueKm = num(plan.intervalKm) > 0 ? num(plan.lastServiceKm) + num(plan.intervalKm) : 0;
    plan.nextDueHours =
      num(plan.intervalHours) > 0 ? num(plan.lastServiceHours) + num(plan.intervalHours) : 0;
    plan.nextDueAt =
      num(plan.intervalDays) > 0 && plan.lastServiceAt
        ? new Date(new Date(plan.lastServiceAt).getTime() + num(plan.intervalDays) * 86400000)
        : undefined;
  }

  // ---- Maintenance plans ----
  async listMaintenancePlans(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.vehicleId) filter.vehicleId = q.vehicleId;
    if (q.active !== undefined) filter.active = String(q.active) !== 'false';
    const plans = await this.plans.find(filter).sort({ active: -1, nextDueAt: 1 }).lean();
    return this.attachPlanState(user, plans);
  }

  private async attachPlanState(user: AuthUser, plans: any[]) {
    const ids = [...new Set(plans.map((p) => String(p.vehicleId)))];
    const vehicles = await this.vehicles.find({ _id: { $in: ids }, companyId: user.companyId }).lean();
    const byId = new Map(vehicles.map((v: any) => [String(v._id), v]));
    const now = Date.now();
    return plans
      .map((plan) => {
        const vehicle: any = byId.get(String(plan.vehicleId));
        const reasons: string[] = [];
        if (plan.nextDueKm > 0 && num(vehicle?.currentKm) >= plan.nextDueKm) reasons.push('km');
        if (plan.nextDueHours > 0 && num(vehicle?.engineHours) >= plan.nextDueHours)
          reasons.push('engine hours');
        if (plan.nextDueAt && new Date(plan.nextDueAt).getTime() <= now) reasons.push('date');
        return {
          ...plan,
          vehicleRegistration: vehicle?.registrationNumber,
          currentKm: vehicle?.currentKm ?? 0,
          currentEngineHours: vehicle?.engineHours ?? 0,
          dueReasons: reasons,
          isDue: reasons.length > 0,
        };
      })
      .sort((a, b) => Number(b.isDue) - Number(a.isDue));
  }

  async createMaintenancePlan(user: AuthUser, dto: any) {
    const vehicle: any = await this.vehicle(user, dto?.vehicleId);
    const name = String(dto?.name || '').trim();
    if (!name) throw new BadRequestException('Plan name is required');
    const lastServiceAt = dateOr(dto?.lastServiceAt, new Date());
    const plan: any = await this.plans.create({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      vehicleId: String(vehicle._id),
      name: name.slice(0, 160),
      type: ['service', 'repair', 'tyre', 'inspection', 'other'].includes(dto?.type) ? dto.type : 'service',
      intervalKm: num(dto?.intervalKm),
      intervalHours: num(dto?.intervalHours),
      intervalDays: num(dto?.intervalDays),
      lastServiceKm: dto?.lastServiceKm !== undefined ? num(dto.lastServiceKm) : num(vehicle.currentKm),
      lastServiceHours:
        dto?.lastServiceHours !== undefined ? num(dto.lastServiceHours) : num(vehicle.engineHours),
      lastServiceAt,
      active: dto?.active !== false,
      notes: dto?.notes ? String(dto.notes).slice(0, 2000) : undefined,
      createdBy: user.sub,
    });
    this.recalcPlan(plan);
    await plan.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.maintenance_plan.created',
      entity: 'maintenancePlan',
      entityId: String(plan._id),
      after: { vehicleId: plan.vehicleId, name: plan.name, intervalKm: plan.intervalKm },
    });
    return plan;
  }

  async updateMaintenancePlan(user: AuthUser, id: string, dto: any) {
    const plan: any = await this.plans.findOne({ _id: id, companyId: user.companyId });
    if (!plan) throw new NotFoundException('Maintenance plan not found');
    assertResourceBranch(user, plan.branchId);
    if (dto?.name !== undefined) {
      const name = String(dto.name).trim();
      if (!name) throw new BadRequestException('Plan name is required');
      plan.name = name.slice(0, 160);
    }
    if (dto?.type !== undefined && ['service', 'repair', 'tyre', 'inspection', 'other'].includes(dto.type))
      plan.type = dto.type;
    for (const key of ['intervalKm', 'intervalHours', 'intervalDays', 'lastServiceKm', 'lastServiceHours']) {
      if (dto?.[key] !== undefined) plan[key] = num(dto[key]);
    }
    if (dto?.lastServiceAt !== undefined) plan.lastServiceAt = dateOr(dto.lastServiceAt);
    if (dto?.active !== undefined) plan.active = Boolean(dto.active);
    if (dto?.notes !== undefined) plan.notes = dto.notes ? String(dto.notes).slice(0, 2000) : undefined;
    this.recalcPlan(plan);
    await plan.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.maintenance_plan.updated',
      entity: 'maintenancePlan',
      entityId: String(id),
      after: { name: plan.name, active: plan.active },
    });
    return plan;
  }

  async deleteMaintenancePlan(user: AuthUser, id: string) {
    const plan: any = await this.plans.findOne({ _id: id, companyId: user.companyId });
    if (!plan) throw new NotFoundException('Maintenance plan not found');
    assertResourceBranch(user, plan.branchId);
    await plan.deleteOne();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.maintenance_plan.deleted',
      entity: 'maintenancePlan',
      entityId: String(id),
      before: { name: plan.name, vehicleId: plan.vehicleId },
    });
    return { success: true };
  }

  async dueMaintenancePlans(user: AuthUser, q: any = {}) {
    const plans = await this.listMaintenancePlans(user, { ...q, active: true });
    return plans.filter((p: any) => p.isDue);
  }

  async generateDueWorkOrders(user: AuthUser, q: any = {}) {
    const due = await this.dueMaintenancePlans(user, q);
    let generated = 0;
    let skipped = 0;
    const created: any[] = [];
    for (const plan of due) {
      const existing = await this.workOrders.findOne({
        companyId: user.companyId,
        planId: String(plan._id),
        status: { $in: ['Open', 'In Progress'] },
      }).lean();
      if (existing) {
        skipped += 1;
        continue;
      }
      const vehicle: any = await this.vehicles.findOne({
        _id: plan.vehicleId,
        companyId: user.companyId,
        status: { $nin: ['Retired', 'Inactive'] },
      });
      if (!vehicle) {
        skipped += 1;
        continue;
      }
      const start = new Date();
      const end = new Date(start.getTime() + 4 * 3600 * 1000);
      const blockId = await this.createBlock(
        user,
        vehicle,
        start,
        end,
        'maintenance',
        `Preventive: ${plan.name}`,
      );
      const order = await this.workOrders.create({
        companyId: user.companyId,
        branchId: plan.branchId || vehicle.branchId,
        vehicleId: String(plan.vehicleId),
        type: plan.type || 'service',
        title: `Preventive: ${plan.name}`.slice(0, 200),
        description: `Auto-generated from plan due by ${(plan.dueReasons || []).join(', ') || 'schedule'}`,
        status: 'Open',
        approvalStatus: 'pending',
        planId: String(plan._id),
        odometer: num(vehicle.currentKm),
        engineHours: num(vehicle.engineHours),
        cost: 0,
        scheduledAt: start,
        downtimeStart: start,
        downtimeEnd: end,
        blockId: blockId ?? undefined,
        createdBy: user.sub,
      });
      await this.auditLog.write({
        companyId: user.companyId,
        branchId: order.branchId,
        actorId: user.sub,
        action: 'fleet.work_order.auto_generated',
        entity: 'maintenanceOrder',
        entityId: String(order._id),
        after: { vehicleId: plan.vehicleId, planId: plan._id, dueReasons: plan.dueReasons },
      });
      created.push(order);
      generated += 1;
      this.events?.publish(
        'maintenance.due',
        user.companyId,
        {
          workOrderId: String(order._id),
          planId: String(plan._id),
          vehicleId: String(vehicle._id),
          registrationNumber: vehicle.registrationNumber,
          title: order.title,
          planName: plan.name,
          branchId: order.branchId,
          scheduledAt: start.toISOString(),
          summary: `Preventive maintenance due for ${vehicle.registrationNumber}: ${plan.name}`,
        },
        `maintenance-due:${String(order._id)}`,
      );
    }
    return { success: true, due: due.length, generated, skipped, workOrders: created };
  }

  async generateDueWorkOrdersForCompany(companyId: string) {
    const user = {
      sub: 'scheduler',
      email: 'scheduler@system.local',
      companyId,
      branchIds: [],
      allBranches: true,
      roleIds: [],
      permissions: [],
    } as AuthUser;
    return this.generateDueWorkOrders(user, {});
  }

  // ---- Work orders (global list) ----
  async listWorkOrders(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.vehicleId) filter.vehicleId = q.vehicleId;
    if (q.status) filter.status = q.status;
    if (q.type) filter.type = q.type;
    if (q.search) {
      const rx = new RegExp(String(q.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 80), 'i');
      mergeOrFilter(filter, [{ title: rx }, { vendor: rx }]);
    }
    const limit = Math.min(Math.max(parseInt(q.limit ?? '200', 10) || 200, 1), 500);
    const rows = await this.workOrders.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
    const ids = [...new Set(rows.map((r: any) => String(r.vehicleId)))];
    const vehicles = await this.vehicles.find({ _id: { $in: ids }, companyId: user.companyId }).lean();
    const byId = new Map(vehicles.map((v: any) => [String(v._id), v]));
    return rows.map((r: any) => ({
      ...r,
      vehicleRegistration: byId.get(String(r.vehicleId))?.registrationNumber,
    }));
  }

  async fleetOpsSummary(user: AuthUser, q: any = {}) {
    const base = this.scope({ companyId: user.companyId }, user, q);
    const now = new Date();
    const [openWorkOrders, openIncidents, activePlans, fuelAgg, tyresFitted] = await Promise.all([
      this.workOrders.countDocuments({ ...base, status: { $in: ['Open', 'In Progress'] } }),
      this.incidents.countDocuments({ ...base, status: { $in: ['Open', 'Dispatched'] } }),
      this.plans.countDocuments({ ...base, active: true }),
      this.fuelLogs.aggregate([
        { $match: { ...base, date: { $gte: new Date(now.getTime() - 30 * 86400000) } } },
        { $group: { _id: null, litres: { $sum: '$litres' }, amount: { $sum: '$amount' } } },
      ]),
      this.tyres.countDocuments({ ...base, status: 'Fitted' }),
    ]);
    return {
      openWorkOrders,
      openIncidents,
      activePlans,
      tyresFitted,
      fuelLast30d: {
        litres: Number(fuelAgg?.[0]?.litres ?? 0),
        amount: Number(fuelAgg?.[0]?.amount ?? 0),
      },
    };
  }

  // ---- Fuel ----
  async listFuelLogs(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.vehicleId) filter.vehicleId = q.vehicleId;
    const limit = Math.min(Math.max(parseInt(q.limit ?? '200', 10) || 200, 1), 500);
    return this.fuelLogs.find(filter).sort({ date: -1 }).limit(limit).lean();
  }

  async createFuelLog(user: AuthUser, dto: any) {
    const vehicle: any = await this.vehicle(user, dto?.vehicleId);
    const litres = num(dto?.litres);
    if (litres <= 0) throw new BadRequestException('Litres must be greater than zero');
    const amount = num(dto?.amount);
    const date = dateOr(dto?.date, new Date());
    const log: any = await this.fuelLogs.create({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      vehicleId: String(vehicle._id),
      date,
      litres,
      amount,
      odometer: num(dto?.odometer),
      engineHours: num(dto?.engineHours),
      station: dto?.station ? String(dto.station).slice(0, 160) : undefined,
      fuelType: dto?.fuelType ? String(dto.fuelType) : undefined,
      fullTank: dto?.fullTank !== false,
      receiptRef: dto?.receiptRef ? String(dto.receiptRef).slice(0, 120) : undefined,
      notes: dto?.notes ? String(dto.notes).slice(0, 1000) : undefined,
      createdBy: user.sub,
    });
    log.expenseId = await this.postExpense(user, {
      vehicleId: String(vehicle._id),
      branchId: vehicle.branchId,
      title: `Fuel — ${vehicle.registrationNumber}`,
      category: 'fuel_tolls',
      amount,
      date,
      vendorName: log.station,
      invoiceRef: log.receiptRef,
      notes: log.notes,
    });
    await log.save();
    if (log.odometer > num(vehicle.currentKm)) {
      await this.vehicles.updateOne({ _id: vehicle._id }, { $set: { currentKm: log.odometer } });
    }
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.fuel_log.created',
      entity: 'fuelLog',
      entityId: String(log._id),
      after: { vehicleId: log.vehicleId, litres, amount },
    });
    return log;
  }

  async updateFuelLog(user: AuthUser, id: string, dto: any) {
    const log: any = await this.fuelLogs.findOne({ _id: id, companyId: user.companyId });
    if (!log) throw new NotFoundException('Fuel log not found');
    assertResourceBranch(user, log.branchId);
    for (const key of ['litres', 'amount', 'odometer', 'engineHours']) {
      if (dto?.[key] !== undefined) log[key] = num(dto[key]);
    }
    if (dto?.date !== undefined) log.date = dateOr(dto.date, log.date);
    if (dto?.station !== undefined) log.station = dto.station ? String(dto.station).slice(0, 160) : undefined;
    if (dto?.fuelType !== undefined) log.fuelType = dto.fuelType ? String(dto.fuelType) : undefined;
    if (dto?.fullTank !== undefined) log.fullTank = Boolean(dto.fullTank);
    if (dto?.receiptRef !== undefined) log.receiptRef = dto.receiptRef ? String(dto.receiptRef).slice(0, 120) : undefined;
    if (dto?.notes !== undefined) log.notes = dto.notes ? String(dto.notes).slice(0, 1000) : undefined;
    await log.save();
    if (log.expenseId) {
      await this.expenses.updateOne(
        { _id: log.expenseId, companyId: user.companyId },
        { $set: { amount: log.amount, date: log.date, vendorName: log.station, invoiceRef: log.receiptRef } },
      );
    } else if (log.amount > 0) {
      const vehicle: any = await this.vehicles
        .findOne({ _id: log.vehicleId, companyId: user.companyId })
        .select('registrationNumber')
        .lean();
      log.expenseId = await this.postExpense(user, {
        vehicleId: log.vehicleId,
        branchId: log.branchId,
        title: `Fuel — ${vehicle?.registrationNumber ?? String(log.vehicleId).slice(-6)}`,
        category: 'fuel_tolls',
        amount: log.amount,
        date: log.date,
        vendorName: log.station,
        invoiceRef: log.receiptRef,
      });
      await log.save();
    }
    return log;
  }

  async deleteFuelLog(user: AuthUser, id: string) {
    const log: any = await this.fuelLogs.findOne({ _id: id, companyId: user.companyId });
    if (!log) throw new NotFoundException('Fuel log not found');
    assertResourceBranch(user, log.branchId);
    await this.removeExpense(user, log.expenseId);
    await log.deleteOne();
    return { success: true };
  }

  async fuelEfficiency(user: AuthUser, q: any = {}) {
    if (!q.vehicleId) throw new BadRequestException('vehicleId is required');
    await this.vehicle(user, q.vehicleId);
    const logs: any[] = await this.fuelLogs
      .find({ companyId: user.companyId, vehicleId: q.vehicleId, fullTank: { $ne: false } })
      .sort({ date: 1, odometer: 1 })
      .lean();
    const entries: any[] = [];
    for (let i = 1; i < logs.length; i++) {
      const prev = logs[i - 1];
      const cur = logs[i];
      if (cur.odometer > prev.odometer && cur.litres > 0) {
        entries.push({
          from: prev.date,
          to: cur.date,
          distanceKm: Math.round((cur.odometer - prev.odometer) * 100) / 100,
          litres: cur.litres,
          kmPerLitre: Math.round(((cur.odometer - prev.odometer) / cur.litres) * 100) / 100,
          odometer: cur.odometer,
        });
      }
    }
    const totalDistanceKm =
      logs.length > 1 ? Math.max(0, Number(logs[logs.length - 1].odometer) - Number(logs[0].odometer)) : 0;
    const totalLitres = logs.slice(1).reduce((sum, log) => sum + num(log.litres), 0);
    return {
      vehicleId: q.vehicleId,
      logs: logs.length,
      entries,
      totalDistanceKm,
      totalLitres,
      kmPerLitre: totalLitres > 0 ? Math.round((totalDistanceKm / totalLitres) * 100) / 100 : null,
      lastOdometer: logs.length ? logs[logs.length - 1].odometer : 0,
    };
  }

  // ---- Tyres ----
  async listTyres(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.vehicleId) filter.vehicleId = q.vehicleId;
    if (q.status) filter.status = q.status;
    return this.tyres.find(filter).sort({ vehicleId: 1, position: 1 }).lean();
  }

  async createTyre(user: AuthUser, dto: any) {
    const vehicle: any = await this.vehicle(user, dto?.vehicleId);
    const serial = String(dto?.serial || '').trim();
    if (!serial) throw new BadRequestException('Tyre serial is required');
    const existing = await this.tyres.exists({ companyId: user.companyId, serial });
    if (existing) throw new BadRequestException('A tyre with this serial already exists');
    const cost = num(dto?.cost);
    const tyre: any = await this.tyres.create({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      vehicleId: String(vehicle._id),
      serial,
      position: TYRE_POSITIONS.includes(dto?.position) ? dto.position : 'OTHER',
      brand: dto?.brand ? String(dto.brand).slice(0, 80) : undefined,
      size: dto?.size ? String(dto.size).slice(0, 60) : undefined,
      installOdometer: num(dto?.installOdometer),
      installDate: dateOr(dto?.installDate, new Date()),
      treadMm: num(dto?.treadMm),
      status: TYRE_STATUSES.includes(dto?.status) ? dto.status : 'Fitted',
      cost,
      vendorName: dto?.vendorName ? String(dto.vendorName).slice(0, 160) : undefined,
      notes: dto?.notes ? String(dto.notes).slice(0, 1000) : undefined,
      createdBy: user.sub,
    });
    tyre.expenseId = await this.postExpense(user, {
      vehicleId: String(vehicle._id),
      branchId: vehicle.branchId,
      title: `Tyre — ${tyre.serial}`,
      category: 'tyres',
      amount: cost,
      date: tyre.installDate,
      vendorName: tyre.vendorName,
      notes: tyre.notes,
    });
    await tyre.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.tyre.created',
      entity: 'tyre',
      entityId: String(tyre._id),
      after: { vehicleId: tyre.vehicleId, serial, position: tyre.position },
    });
    return tyre;
  }

  async updateTyre(user: AuthUser, id: string, dto: any) {
    const tyre: any = await this.tyres.findOne({ _id: id, companyId: user.companyId });
    if (!tyre) throw new NotFoundException('Tyre not found');
    assertResourceBranch(user, tyre.branchId);
    for (const key of ['serial', 'brand', 'size', 'notes']) {
      if (dto?.[key] !== undefined) tyre[key] = dto[key] ? String(dto[key]) : undefined;
    }
    if (dto?.position !== undefined && TYRE_POSITIONS.includes(dto.position)) tyre.position = dto.position;
    if (dto?.status !== undefined && TYRE_STATUSES.includes(dto.status)) {
      tyre.status = dto.status;
      if (['Retired', 'Retread'].includes(dto.status)) tyre.removedAt = new Date();
    }
    for (const key of ['installOdometer', 'treadMm', 'cost']) {
      if (dto?.[key] !== undefined) tyre[key] = num(dto[key]);
    }
    if (dto?.installDate !== undefined) tyre.installDate = dateOr(dto.installDate);
    if (dto?.vendorName !== undefined) tyre.vendorName = dto.vendorName ? String(dto.vendorName) : undefined;
    await tyre.save();
    if (tyre.expenseId) {
      await this.expenses.updateOne(
        { _id: tyre.expenseId, companyId: user.companyId },
        { $set: { amount: tyre.cost, vendorName: tyre.vendorName } },
      );
    } else if (tyre.cost > 0) {
      tyre.expenseId = await this.postExpense(user, {
        vehicleId: tyre.vehicleId,
        branchId: tyre.branchId,
        title: `Tyre — ${tyre.serial}`,
        category: 'tyres',
        amount: tyre.cost,
        date: tyre.installDate,
        vendorName: tyre.vendorName,
      });
      await tyre.save();
    }
    return tyre;
  }

  async rotateTyre(user: AuthUser, id: string, dto: any) {
    const tyre: any = await this.tyres.findOne({ _id: id, companyId: user.companyId });
    if (!tyre) throw new NotFoundException('Tyre not found');
    assertResourceBranch(user, tyre.branchId);
    const to = TYRE_POSITIONS.includes(dto?.position) ? dto.position : tyre.position;
    tyre.history = [
      ...(tyre.history ?? []),
      {
        action: 'rotation',
        from: tyre.position,
        to,
        odometer: num(dto?.odometer),
        at: new Date(),
        by: user.sub,
      },
    ];
    tyre.position = to;
    if (dto?.odometer !== undefined) tyre.installOdometer = num(dto.odometer);
    await tyre.save();
    return tyre;
  }

  async deleteTyre(user: AuthUser, id: string) {
    const tyre: any = await this.tyres.findOne({ _id: id, companyId: user.companyId });
    if (!tyre) throw new NotFoundException('Tyre not found');
    assertResourceBranch(user, tyre.branchId);
    await this.removeExpense(user, tyre.expenseId);
    await tyre.deleteOne();
    return { success: true };
  }

  // ---- Incidents / breakdown tickets ----
  async listIncidents(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.vehicleId) filter.vehicleId = q.vehicleId;
    if (q.status) filter.status = q.status;
    if (q.type) filter.type = q.type;
    const rows: any[] = await this.incidents.find(filter).sort({ reportedAt: -1 }).lean();
    const now = Date.now();
    return rows.map((row) => ({
      ...row,
      slaBreached:
        Boolean(row.slaBreached) ||
        (row.slaDueAt && !['Resolved', 'Closed'].includes(String(row.status)) && new Date(row.slaDueAt).getTime() < now),
    }));
  }

  async createIncident(user: AuthUser, dto: any) {
    const vehicle: any = await this.vehicle(user, dto?.vehicleId);
    const description = String(dto?.description || '').trim();
    if (!description) throw new BadRequestException('Incident description is required');
    const ticketNumber = await this.counters.next(`incident:${user.companyId}`, 'BD-', 6);
    const reportedAt = dateOr(dto?.reportedAt, new Date());
    const downtimeStart = dateOr(dto?.downtimeStart, reportedAt);
    const downtimeEnd =
      dateOr(dto?.downtimeEnd, new Date(downtimeStart.getTime() + 4 * 3600 * 1000)) ?? undefined;
    const blockId = await this.createBlock(
      user,
      vehicle,
      downtimeStart,
      downtimeEnd,
      'breakdown',
      `${ticketNumber}: ${description}`,
    );
    const severity = ['low', 'medium', 'high', 'critical'].includes(dto?.severity) ? dto.severity : 'medium';
    const slaMinutes = Number(dto?.slaMinutes) > 0
      ? Number(dto.slaMinutes)
      : ({ critical: 60, high: 240, medium: 480, low: 1440 } as Record<string, number>)[severity];
    const incident: any = await this.incidents.create({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      vehicleId: String(vehicle._id),
      ticketNumber,
      reportedAt,
      type: INCIDENT_TYPES.includes(dto?.type) ? dto.type : 'breakdown',
      severity,
      slaMinutes,
      slaDueAt: new Date(reportedAt.getTime() + slaMinutes * 60000),
      status: 'Open',
      description: description.slice(0, 2000),
      location: dto?.location ? String(dto.location).slice(0, 200) : undefined,
      vendorId: dto?.vendorId ? String(dto.vendorId) : undefined,
      vendorName: dto?.vendorName ? String(dto.vendorName).slice(0, 160) : undefined,
      assignedTo: dto?.assignedTo ? String(dto.assignedTo).slice(0, 160) : undefined,
      downtimeStart,
      downtimeEnd,
      blockId,
      cost: num(dto?.cost),
      createdBy: user.sub,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.incident.created',
      entity: 'vehicleIncident',
      entityId: String(incident._id),
      after: { ticketNumber, vehicleId: incident.vehicleId, severity: incident.severity },
    });
    return incident;
  }

  async updateIncident(user: AuthUser, id: string, dto: any) {
    const incident: any = await this.incidents.findOne({ _id: id, companyId: user.companyId });
    if (!incident) throw new NotFoundException('Incident not found');
    assertResourceBranch(user, incident.branchId);
    if (dto?.status !== undefined && INCIDENT_STATUSES.includes(dto.status)) {
      incident.status = dto.status;
      if (incident.slaDueAt && new Date(incident.slaDueAt).getTime() < Date.now()) {
        incident.slaBreached = true;
      }
      if (['Resolved', 'Closed'].includes(dto.status)) {
        incident.downtimeEnd = dateOr(dto?.downtimeEnd, new Date());
        incident.resolvedBy = user.sub;
        await this.removeBlock(user, incident.blockId);
        incident.blockId = undefined;
        if (num(dto?.cost) > 0) incident.cost = num(dto.cost);
        if (incident.cost > 0 && !incident.expenseId) {
          incident.expenseId = await this.postExpense(user, {
            vehicleId: incident.vehicleId,
            branchId: incident.branchId,
            title: `Breakdown ${incident.ticketNumber}`,
            category: 'breakdown',
            amount: incident.cost,
            date: incident.downtimeEnd,
            vendorName: incident.vendorName,
            notes: incident.description,
          });
        }
      }
    }
    for (const key of ['type', 'severity', 'description', 'location', 'vendorId', 'vendorName', 'assignedTo', 'resolution']) {
      if (dto?.[key] !== undefined) incident[key] = dto[key] ? String(dto[key]) : undefined;
    }
    if (dto?.cost !== undefined) incident.cost = num(dto.cost);
    if (dto?.downtimeStart !== undefined) incident.downtimeStart = dateOr(dto.downtimeStart);
    if (dto?.downtimeEnd !== undefined && !['Resolved', 'Closed'].includes(incident.status)) {
      incident.downtimeEnd = dateOr(dto.downtimeEnd);
    }
    await incident.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.incident.updated',
      entity: 'vehicleIncident',
      entityId: String(id),
      after: { status: incident.status, cost: incident.cost },
    });
    return incident;
  }

  async escalateIncident(user: AuthUser, id: string, dto: { reason?: string; assignTo?: string } = {}) {
    const incident: any = await this.incidents.findOne({ _id: id, companyId: user.companyId });
    if (!incident) throw new NotFoundException('Incident not found');
    assertResourceBranch(user, incident.branchId);
    if (['Resolved', 'Closed'].includes(String(incident.status))) {
      throw new BadRequestException('Resolved or closed incidents cannot be escalated');
    }
    incident.escalatedAt = new Date();
    incident.status = 'Dispatched';
    if (dto?.assignTo) incident.assignedTo = String(dto.assignTo).slice(0, 160);
    if (dto?.reason) incident.resolution = `ESCALATED: ${String(dto.reason).slice(0, 1000)}`;
    await incident.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.incident.escalated',
      entity: 'vehicleIncident',
      entityId: String(incident._id),
      after: { status: incident.status, reason: dto?.reason },
    });
    return incident;
  }

  async assignIncidentTow(user: AuthUser, id: string, dto: { vendorId?: string; assignedTo?: string; notes?: string }) {
    const incident: any = await this.incidents.findOne({ _id: id, companyId: user.companyId });
    if (!incident) throw new NotFoundException('Incident not found');
    assertResourceBranch(user, incident.branchId);
    const vendor: any = dto?.vendorId
      ? await this.vendors.findOne({ _id: dto.vendorId, companyId: user.companyId }).lean()
      : null;
    if (dto?.vendorId && !vendor) throw new NotFoundException('Towing vendor not found');
    if (vendor && vendor.type !== 'towing' && vendor.type !== 'workshop') {
      throw new BadRequestException('Selected vendor is not a towing/workshop vendor');
    }
    incident.status = 'Dispatched';
    if (vendor) {
      incident.vendorId = String(vendor._id);
      incident.vendorName = vendor.name;
    }
    if (dto?.assignedTo) incident.assignedTo = String(dto.assignedTo).slice(0, 160);
    if (dto?.notes) incident.resolution = `TOW DISPATCH: ${String(dto.notes).slice(0, 1000)}`;
    await incident.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.incident.tow_assigned',
      entity: 'vehicleIncident',
      entityId: String(incident._id),
      after: { vendorId: incident.vendorId, vendorName: incident.vendorName },
    });
    return incident;
  }

  async resolveIncident(user: AuthUser, id: string, dto: any = {}) {
    return this.updateIncident(user, id, { ...dto, status: 'Resolved' });
  }

  async deleteIncident(user: AuthUser, id: string) {
    const incident: any = await this.incidents.findOne({ _id: id, companyId: user.companyId });
    if (!incident) throw new NotFoundException('Incident not found');
    assertResourceBranch(user, incident.branchId);
    await this.removeBlock(user, incident.blockId);
    await this.removeExpense(user, incident.expenseId);
    await incident.deleteOne();
    return { success: true };
  }

  // ---- Insurance claims ----
  async listInsuranceClaims(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.vehicleId) filter.vehicleId = String(q.vehicleId);
    if (q.status) filter.status = String(q.status);
    return this.claims.find(filter).sort({ createdAt: -1 }).limit(300).lean();
  }

  async createInsuranceClaim(user: AuthUser, dto: any) {
    const vehicle: any = await this.vehicle(user, dto?.vehicleId);
    const claimNumber = await this.counters.next(`insurance-claim:${user.companyId}`, 'CLM-', 6);
    const claim = await this.claims.create({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      vehicleId: String(vehicle._id),
      incidentId: dto?.incidentId ? String(dto.incidentId) : undefined,
      claimNumber,
      insurer: dto?.insurer ? String(dto.insurer).slice(0, 160) : undefined,
      policyNo: dto?.policyNo ? String(dto.policyNo).slice(0, 120) : undefined,
      claimType: dto?.claimType ? String(dto.claimType).slice(0, 80) : 'accident',
      claimedAmount: num(dto?.claimedAmount),
      approvedAmount: num(dto?.approvedAmount),
      status: ['filed', 'survey', 'approved', 'settled', 'closed', 'rejected'].includes(dto?.status) ? dto.status : 'filed',
      surveyorName: dto?.surveyorName ? String(dto.surveyorName).slice(0, 160) : undefined,
      surveyorPhone: dto?.surveyorPhone ? String(dto.surveyorPhone).slice(0, 40) : undefined,
      surveyedAt: dateOr(dto?.surveyedAt),
      settledAt: dateOr(dto?.settledAt),
      settlementRef: dto?.settlementRef ? String(dto.settlementRef).slice(0, 160) : undefined,
      documents: Array.isArray(dto?.documents) ? dto.documents.slice(0, 30) : [],
      notes: dto?.notes ? String(dto.notes).slice(0, 2000) : undefined,
      createdBy: user.sub,
    });
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.insurance_claim.created',
      entity: 'insuranceClaim',
      entityId: String(claim._id),
      after: { claimNumber, vehicleId: claim.vehicleId, claimedAmount: claim.claimedAmount },
    });
    return claim;
  }

  async updateInsuranceClaim(user: AuthUser, id: string, dto: any) {
    const claim: any = await this.claims.findOne({ _id: id, companyId: user.companyId });
    if (!claim) throw new NotFoundException('Insurance claim not found');
    assertResourceBranch(user, claim.branchId);
    if (dto?.status !== undefined) {
      if (!['filed', 'survey', 'approved', 'settled', 'closed', 'rejected'].includes(String(dto.status))) {
        throw new BadRequestException('Invalid insurance claim status');
      }
      claim.status = dto.status;
      if (dto.status === 'settled') claim.settledAt = dateOr(dto.settledAt, new Date());
    }
    for (const key of ['insurer', 'policyNo', 'claimType', 'surveyorName', 'surveyorPhone', 'settlementRef', 'notes']) {
      if (dto?.[key] !== undefined) claim[key] = dto[key] ? String(dto[key]).slice(0, 2000) : undefined;
    }
    if (dto?.claimedAmount !== undefined) claim.claimedAmount = num(dto.claimedAmount);
    if (dto?.approvedAmount !== undefined) claim.approvedAmount = num(dto.approvedAmount);
    if (dto?.surveyedAt !== undefined) claim.surveyedAt = dateOr(dto.surveyedAt);
    if (Array.isArray(dto?.documents)) claim.documents = dto.documents.slice(0, 30);
    if (claim.status === 'settled' && Number(claim.approvedAmount) > 0) {
      const settlement = await this.settlements.findOneAndUpdate(
        { companyId: user.companyId, claimId: String(claim._id) },
        {
          $set: {
            amount: Number(claim.approvedAmount),
            reference: claim.settlementRef,
          },
          $setOnInsert: {
            companyId: user.companyId,
            branchId: claim.branchId,
            claimId: String(claim._id),
            claimNumber: claim.claimNumber,
            vehicleId: claim.vehicleId,
            receivedAt: claim.settledAt || new Date(),
            createdBy: user.sub,
          },
        },
        { new: true, upsert: true },
      );
      claim.settlementId = String(settlement._id);
      claim.settledAmount = Number(claim.approvedAmount);
    }
    await claim.save();
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'fleet.insurance_claim.updated',
      entity: 'insuranceClaim',
      entityId: String(claim._id),
      after: { status: claim.status, approvedAmount: claim.approvedAmount },
    });
    return claim;
  }

  async listInsuranceSettlements(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.claimId) filter.claimId = String(q.claimId);
    return this.settlements.find(filter).sort({ receivedAt: -1 }).limit(500).lean();
  }

  // ---- Vendors ----
  async listVendors(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.active !== undefined) filter.active = String(q.active) !== 'false';
    if (q.type) filter.type = q.type;
    return this.vendors.find(filter).sort({ name: 1 }).lean();
  }

  async createVendor(user: AuthUser, dto: any) {
    const name = String(dto?.name || '').trim();
    if (!name) throw new BadRequestException('Vendor name is required');
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    const vendor = await this.vendors.create({
      companyId: user.companyId,
      branchId,
      name: name.slice(0, 160),
      type: ['workshop', 'parts', 'fuel', 'towing', 'insurance', 'other'].includes(dto?.type) ? dto.type : 'workshop',
      contactName: dto?.contactName ? String(dto.contactName).slice(0, 120) : undefined,
      phone: dto?.phone ? String(dto.phone).slice(0, 30) : undefined,
      email: dto?.email ? String(dto.email).slice(0, 120) : undefined,
      gstin: dto?.gstin ? String(dto.gstin).toUpperCase().slice(0, 20) : undefined,
      address: dto?.address ? String(dto.address).slice(0, 500) : undefined,
      paymentTermsDays: num(dto?.paymentTermsDays),
      rating: Math.min(5, num(dto?.rating)),
      active: dto?.active !== false,
      contractStart: dateOr(dto?.contractStart),
      contractEnd: dateOr(dto?.contractEnd),
      contractRef: dto?.contractRef ? String(dto.contractRef).slice(0, 200) : undefined,
      complianceDocs: Array.isArray(dto?.complianceDocs) ? dto.complianceDocs.slice(0, 20).map(String) : [],
      notes: dto?.notes ? String(dto.notes).slice(0, 1000) : undefined,
      createdBy: user.sub,
    });
    return vendor;
  }

  async updateVendor(user: AuthUser, id: string, dto: any) {
    const vendor: any = await this.vendors.findOne({ _id: id, companyId: user.companyId });
    if (!vendor) throw new NotFoundException('Vendor not found');
    assertResourceBranch(user, vendor.branchId);
    for (const key of ['name', 'type', 'contactName', 'phone', 'email', 'address', 'notes']) {
      if (dto?.[key] !== undefined) vendor[key] = dto[key] ? String(dto[key]) : undefined;
    }
    if (dto?.gstin !== undefined) vendor.gstin = dto.gstin ? String(dto.gstin).toUpperCase().slice(0, 20) : undefined;
    if (dto?.paymentTermsDays !== undefined) vendor.paymentTermsDays = num(dto.paymentTermsDays);
    if (dto?.rating !== undefined) vendor.rating = Math.min(5, num(dto.rating));
    if (dto?.active !== undefined) vendor.active = Boolean(dto.active);
    if (dto?.contractStart !== undefined) vendor.contractStart = dateOr(dto.contractStart);
    if (dto?.contractEnd !== undefined) vendor.contractEnd = dateOr(dto.contractEnd);
    if (dto?.contractRef !== undefined) vendor.contractRef = dto.contractRef ? String(dto.contractRef).slice(0, 200) : undefined;
    if (Array.isArray(dto?.complianceDocs)) vendor.complianceDocs = dto.complianceDocs.slice(0, 20).map(String);
    await vendor.save();
    return vendor;
  }

  async deleteVendor(user: AuthUser, id: string) {
    const vendor: any = await this.vendors.findOne({ _id: id, companyId: user.companyId });
    if (!vendor) throw new NotFoundException('Vendor not found');
    assertResourceBranch(user, vendor.branchId);
    await vendor.deleteOne();
    return { success: true };
  }

  // ---- Parts catalogue ----
  async listParts(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.active !== undefined) filter.active = String(q.active) !== 'false';
    if (q.search) {
      const rx = new RegExp(String(q.search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 80), 'i');
      mergeOrFilter(filter, [{ name: rx }, { partNumber: rx }]);
    }
    return this.parts.find(filter).sort({ name: 1 }).lean();
  }

  async createPart(user: AuthUser, dto: any) {
    const name = String(dto?.name || '').trim();
    if (!name) throw new BadRequestException('Part name is required');
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    return this.parts.create({
      companyId: user.companyId,
      branchId,
      name: name.slice(0, 160),
      partNumber: dto?.partNumber ? String(dto.partNumber).slice(0, 80) : undefined,
      category: dto?.category ? String(dto.category).slice(0, 80) : undefined,
      unit: dto?.unit ? String(dto.unit).slice(0, 20) : 'unit',
      unitCost: num(dto?.unitCost),
      stockQty: num(dto?.stockQty),
      reorderLevel: num(dto?.reorderLevel),
      vendorId: dto?.vendorId ? String(dto.vendorId) : undefined,
      active: dto?.active !== false,
      notes: dto?.notes ? String(dto.notes).slice(0, 1000) : undefined,
    });
  }

  async updatePart(user: AuthUser, id: string, dto: any) {
    const part: any = await this.parts.findOne({ _id: id, companyId: user.companyId });
    if (!part) throw new NotFoundException('Part not found');
    assertResourceBranch(user, part.branchId);
    for (const key of ['name', 'partNumber', 'category', 'unit', 'vendorId', 'notes']) {
      if (dto?.[key] !== undefined) part[key] = dto[key] ? String(dto[key]) : undefined;
    }
    for (const key of ['unitCost', 'stockQty', 'reorderLevel']) {
      if (dto?.[key] !== undefined) part[key] = num(dto[key]);
    }
    if (dto?.active !== undefined) part.active = Boolean(dto.active);
    await part.save();
    return part;
  }

  async deletePart(user: AuthUser, id: string) {
    const part: any = await this.parts.findOne({ _id: id, companyId: user.companyId });
    if (!part) throw new NotFoundException('Part not found');
    assertResourceBranch(user, part.branchId);
    await part.deleteOne();
    return { success: true };
  }

  // ---- Purchase orders & vendor scorecard ----
  async listPurchaseOrders(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    this.scope(filter, user, q);
    if (q.vendorId) filter.vendorId = String(q.vendorId);
    if (q.status) filter.status = String(q.status);
    return this.purchaseOrders.find(filter).sort({ createdAt: -1 }).limit(300).lean();
  }

  async createPurchaseOrder(user: AuthUser, dto: any) {
    const vendor: any = await this.vendors.findOne({ _id: dto?.vendorId, companyId: user.companyId }).lean();
    if (!vendor) throw new NotFoundException('Vendor not found');
    assertResourceBranch(user, vendor.branchId);
    const rawItems = Array.isArray(dto?.items) ? dto.items : [];
    if (rawItems.length === 0) throw new BadRequestException('At least one purchase-order line is required');
    const items = rawItems.slice(0, 100).map((row: any) => {
      const quantity = num(row?.quantity);
      const unitCost = num(row?.unitCost);
      if (quantity <= 0) throw new BadRequestException('Purchase-order quantity must be greater than zero');
      return {
        partId: row?.partId ? String(row.partId) : undefined,
        description: String(row?.description || 'Item').trim().slice(0, 240),
        quantity,
        unitCost,
        taxRate: Math.min(28, num(row?.taxRate)),
        receivedQty: 0,
      };
    });
    const subtotal = Math.round(items.reduce((sum, row) => sum + row.quantity * row.unitCost, 0) * 100) / 100;
    const taxAmount = Math.round(
      items.reduce((sum, row) => sum + (row.quantity * row.unitCost * (row.taxRate || 0)) / 100, 0) * 100,
    ) / 100;
    const poNumber = await this.counters.next(`purchase-order:${user.companyId}`, 'PO-', 6);
    return this.purchaseOrders.create({
      companyId: user.companyId,
      branchId: vendor.branchId,
      poNumber,
      vendorId: String(vendor._id),
      vendorName: vendor.name,
      items,
      subtotal,
      taxAmount,
      total: Math.round((subtotal + taxAmount) * 100) / 100,
      status: 'draft',
      expectedAt: dateOr(dto?.expectedAt),
      notes: dto?.notes ? String(dto.notes).slice(0, 2000) : undefined,
      createdBy: user.sub,
    });
  }

  async updatePurchaseOrder(user: AuthUser, id: string, dto: any) {
    const order: any = await this.purchaseOrders.findOne({ _id: id, companyId: user.companyId });
    if (!order) throw new NotFoundException('Purchase order not found');
    assertResourceBranch(user, order.branchId);
    if (['received', 'cancelled'].includes(String(order.status))) {
      throw new BadRequestException('Received or cancelled purchase orders cannot be edited');
    }
    if (dto?.expectedAt !== undefined) order.expectedAt = dateOr(dto.expectedAt);
    if (dto?.notes !== undefined) order.notes = dto.notes ? String(dto.notes).slice(0, 2000) : undefined;

    const next = dto?.status ? String(dto.status) : undefined;
    if (next) {
      const allowed: Record<string, string[]> = {
        draft: ['submitted', 'approved', 'cancelled'],
        submitted: ['approved', 'cancelled'],
        approved: ['received', 'cancelled'],
        received: [],
        cancelled: [],
      };
      if (!(allowed[String(order.status)] || []).includes(next)) {
        throw new BadRequestException(`Cannot move purchase order from ${order.status} to ${next}`);
      }
      order.status = next;
      if (next === 'approved') {
        order.approvedBy = user.sub;
        order.approvedAt = new Date();
      }
      if (next === 'received') {
        order.receivedBy = user.sub;
        order.receivedAt = new Date();
        for (const item of order.items || []) {
          if (!item.partId) continue;
          item.receivedQty = Number(item.receivedQty || item.quantity || 0);
          await this.parts.updateOne(
            { _id: item.partId, companyId: user.companyId },
            { $inc: { stockQty: Number(item.receivedQty || 0) } },
          );
        }
      }
    }
    await order.save();
    return order;
  }

  async matchPurchaseOrderInvoice(
    user: AuthUser,
    id: string,
    dto: { invoiceNumber?: string; invoiceDate?: string; invoiceAmount?: number; notes?: string },
  ) {
    const order: any = await this.purchaseOrders.findOne({ _id: id, companyId: user.companyId });
    if (!order) throw new NotFoundException('Purchase order not found');
    assertResourceBranch(user, order.branchId);
    if (order.status === 'cancelled') throw new BadRequestException('Cancelled purchase orders cannot be invoice-matched');
    const invoiceNumber = String(dto?.invoiceNumber || '').trim();
    const invoiceAmount = num(dto?.invoiceAmount);
    if (!invoiceNumber) throw new BadRequestException('Vendor invoice number is required');
    if (invoiceAmount <= 0) throw new BadRequestException('Vendor invoice amount must be positive');
    const poTotal = num(order.total);
    const variance = Math.round((invoiceAmount - poTotal) * 100) / 100;
    const tolerance = Math.max(1, poTotal * 0.01);
    order.vendorInvoiceNumber = invoiceNumber.slice(0, 120);
    order.vendorInvoiceDate = dateOr(dto?.invoiceDate, new Date());
    order.vendorInvoiceAmount = invoiceAmount;
    order.invoiceMatchStatus = Math.abs(variance) <= tolerance ? 'matched' : 'variance';
    order.invoiceMatchNotes = dto?.notes ? String(dto.notes).slice(0, 1000) : undefined;
    order.invoiceMatchedBy = user.sub;
    order.invoiceMatchedAt = new Date();
    await order.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: order.branchId,
      actorId: user.sub,
      action: 'fleet.purchase_order.invoice_matched',
      entity: 'purchaseOrder',
      entityId: String(order._id),
      after: {
        poNumber: order.poNumber,
        vendorInvoiceNumber: order.vendorInvoiceNumber,
        poTotal,
        invoiceAmount,
        variance,
        status: order.invoiceMatchStatus,
      },
    });
    return { success: true, order, variance, tolerance, status: order.invoiceMatchStatus };
  }

  async vendorScorecard(user: AuthUser, vendorId: string) {
    const vendor: any = await this.vendors.findOne({ _id: vendorId, companyId: user.companyId }).lean();
    if (!vendor) throw new NotFoundException('Vendor not found');
    assertResourceBranch(user, vendor.branchId);
    const orders: any[] = await this.purchaseOrders
      .find({ companyId: user.companyId, vendorId: String(vendorId) })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    const received = orders.filter((o) => o.status === 'received' && o.receivedAt);
    const onTime = received.filter((o) => {
      if (!o.expectedAt || !o.receivedAt) return false;
      return new Date(o.receivedAt).getTime() <= new Date(o.expectedAt).getTime() + 86400000;
    });
    const leadDays = received
      .map((o) => {
        const start = new Date(o.createdAt || o.approvedAt || o.receivedAt).getTime();
        const end = new Date(o.receivedAt).getTime();
        return Math.max(0, (end - start) / 86400000);
      })
      .filter((d) => Number.isFinite(d));
    const avgLeadDays = leadDays.length
      ? Math.round((leadDays.reduce((sum, value) => sum + value, 0) / leadDays.length) * 10) / 10
      : 0;
    const onTimeRate = received.length ? Math.round((onTime.length / received.length) * 1000) / 10 : 0;
    const quality = Math.min(5, Math.max(0, Number(vendor.rating || 0)));
    const qualityScore = Math.round((quality / 5) * 1000) / 10;
    const invoiced = orders.filter((o) => o.invoiceMatchStatus && o.invoiceMatchStatus !== 'unmatched');
    const matchedInvoices = invoiced.filter((o) => o.invoiceMatchStatus === 'matched');
    const invoiceMatchRate = invoiced.length ? Math.round((matchedInvoices.length / invoiced.length) * 1000) / 10 : 0;
    const score = Math.round((onTimeRate * 0.5 + qualityScore * 0.3 + Math.max(0, 100 - avgLeadDays * 2) * 0.2) * 10) / 10;
    return {
      vendor,
      totals: {
        purchaseOrders: orders.length,
        received: received.length,
        open: orders.filter((o) => !['received', 'cancelled'].includes(o.status)).length,
        cancelled: orders.filter((o) => o.status === 'cancelled').length,
        spend: Math.round(orders.filter((o) => o.status !== 'cancelled').reduce((sum, o) => sum + Number(o.total || 0), 0) * 100) / 100,
      },
      metrics: {
        onTimeRate,
        avgLeadDays,
        qualityScore,
        score,
        invoiceMatchRate,
        invoicedOrders: invoiced.length,
        invoiceVariances: invoiced.filter((o) => o.invoiceMatchStatus === 'variance').length,
      },
      recentOrders: orders.slice(0, 10),
    };
  }

  // ---- Telematics devices / adapters ----
  private telematicsSecretHash(secret: string) {
    return crypto.createHash('sha256').update(String(secret)).digest('hex');
  }

  private telematicsSecretMatches(stored: string | undefined, token: string) {
    const expected = this.telematicsSecretHash(token);
    const a = Buffer.from(String(stored || ''));
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  async listTelematicsDevices(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.vehicleId) filter.vehicleId = String(q.vehicleId);
    if (q.status) filter.status = String(q.status);
    return this.telematicsDevices
      .find(filter)
      .select('-secretHash -secretEnc')
      .sort({ createdAt: -1 })
      .limit(300)
      .lean();
  }

  private safeDevice(device: any, extra: Record<string, any> = {}) {
    if (!device) return device;
    const raw = typeof device.toObject === 'function' ? device.toObject() : { ...device };
    const { secretHash: _hash, secretEnc: _enc, ...safe } = raw;
    return { ...safe, ...extra };
  }

  async createTelematicsDevice(user: AuthUser, dto: any) {
    const vehicle: any = await this.vehicle(user, dto?.vehicleId);
    const deviceId = String(dto?.deviceId || '').trim();
    if (!deviceId) throw new BadRequestException('deviceId is required');
    const exists = await this.telematicsDevices.exists({ companyId: user.companyId, deviceId });
    if (exists) throw new BadRequestException('A device with this deviceId already exists');
    let tlsFingerprint: string | undefined;
    try {
      tlsFingerprint = normalizeCertFingerprint(dto?.tlsFingerprint);
    } catch (err: any) {
      throw new BadRequestException(err?.message || 'Invalid TLS fingerprint');
    }
    const secret = String(dto?.secret || crypto.randomBytes(24).toString('hex'));
    const device = await this.telematicsDevices.create({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      vehicleId: String(vehicle._id),
      deviceId,
      serialNumber: dto?.serialNumber ? String(dto.serialNumber).slice(0, 120) : undefined,
      protocol: ['webhook', 'oem_tls', 'mqtt', 'obd'].includes(dto?.protocol) ? dto.protocol : 'webhook',
      provider: dto?.provider ? String(dto.provider).slice(0, 80) : undefined,
      firmware: dto?.firmware ? String(dto.firmware).slice(0, 80) : undefined,
      simNumber: dto?.simNumber ? String(dto.simNumber).slice(0, 40) : undefined,
      tlsFingerprint,
      status: 'active',
      secretHash: this.telematicsSecretHash(secret),
      secretEnc: String(encryptValue(secret)),
      installedAt: dateOr(dto?.installedAt, new Date()),
      metadata: dto?.metadata && typeof dto.metadata === 'object' ? dto.metadata : {},
      createdBy: user.sub,
    });
    return this.safeDevice(device, { secret });
  }

  async updateTelematicsDevice(user: AuthUser, id: string, dto: any) {
    const device: any = await this.telematicsDevices.findOne({ _id: id, companyId: user.companyId });
    if (!device) throw new NotFoundException('Telematics device not found');
    assertResourceBranch(user, device.branchId);
    for (const key of ['serialNumber', 'provider', 'firmware', 'simNumber', 'metadata']) {
      if (dto?.[key] !== undefined) device[key] = dto[key];
    }
    if (dto?.tlsFingerprint !== undefined) {
      try {
        device.tlsFingerprint = normalizeCertFingerprint(dto.tlsFingerprint);
      } catch (err: any) {
        throw new BadRequestException(err?.message || 'Invalid TLS fingerprint');
      }
    }
    if (dto?.protocol && ['webhook', 'oem_tls', 'mqtt', 'obd'].includes(dto.protocol)) device.protocol = dto.protocol;
    if (dto?.status && ['active', 'inactive', 'retired'].includes(dto.status)) device.status = dto.status;
    let secret: string | undefined;
    if (dto?.rotateSecret) {
      secret = crypto.randomBytes(24).toString('hex');
      device.secretHash = this.telematicsSecretHash(secret);
      device.secretEnc = String(encryptValue(secret));
    }
    await device.save();
    return this.safeDevice(device, secret ? { secret } : {});
  }

  async deleteTelematicsDevice(user: AuthUser, id: string) {
    const device: any = await this.telematicsDevices.findOne({ _id: id, companyId: user.companyId });
    if (!device) throw new NotFoundException('Telematics device not found');
    assertResourceBranch(user, device.branchId);
    device.status = 'retired';
    await device.save();
    return { success: true };
  }

  // ---- Geofences / alert rules ----
  async getTelematicsRules(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.branchId && q.branchId !== 'all') filter.branchId = String(q.branchId);
    let rule = await this.telematicsRules.findOne({ ...filter, active: true }).sort({ branchId: -1 }).lean();
    if (!rule) {
      rule = await this.telematicsRules.create({
        companyId: user.companyId,
        branchId: q.branchId && q.branchId !== 'all' ? String(q.branchId) : undefined,
        overspeedKph: Number(process.env.TELEMETRY_OVERSPEED_KPH || 80),
        idleMinutes: 10,
        fuelDropPct: 15,
        geofenceAlerts: true,
        immobilizerAlerts: true,
        active: true,
      });
    }
    return rule;
  }

  async upsertTelematicsRules(user: AuthUser, dto: any) {
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    return this.telematicsRules.findOneAndUpdate(
      { companyId: user.companyId, branchId: branchId ?? null },
      {
        $set: {
          companyId: user.companyId,
          branchId,
          overspeedKph: Math.max(20, Math.min(200, num(dto?.overspeedKph) || 80)),
          idleMinutes: Math.max(1, Math.min(240, num(dto?.idleMinutes) || 10)),
          fuelDropPct: Math.max(1, Math.min(100, num(dto?.fuelDropPct) || 15)),
          geofenceAlerts: dto?.geofenceAlerts !== false,
          immobilizerAlerts: dto?.immobilizerAlerts !== false,
          active: dto?.active !== false,
          updatedBy: user.sub,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }

  async listGeofences(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.active !== undefined) filter.active = String(q.active) !== 'false';
    return this.geofences.find(filter).sort({ name: 1 }).lean();
  }

  async createGeofence(user: AuthUser, dto: any) {
    const name = String(dto?.name || '').trim();
    if (!name) throw new BadRequestException('Geofence name is required');
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    const type = dto?.type === 'polygon' ? 'polygon' : 'circle';
    if (type === 'circle' && (!Number.isFinite(Number(dto?.centerLat)) || !Number.isFinite(Number(dto?.centerLng)))) {
      throw new BadRequestException('Circle geofence requires centerLat and centerLng');
    }
    return this.geofences.create({
      companyId: user.companyId,
      branchId,
      name: name.slice(0, 160),
      type,
      centerLat: dto?.centerLat !== undefined ? Number(dto.centerLat) : undefined,
      centerLng: dto?.centerLng !== undefined ? Number(dto.centerLng) : undefined,
      radiusM: dto?.radiusM !== undefined ? Math.max(10, Number(dto.radiusM)) : undefined,
      points: Array.isArray(dto?.points)
        ? dto.points.map((point: any) => ({ lat: Number(point.lat), lng: Number(point.lng) }))
        : [],
      alertOnEnter: dto?.alertOnEnter !== false,
      alertOnExit: dto?.alertOnExit !== false,
      active: dto?.active !== false,
      createdBy: user.sub,
    });
  }

  async updateGeofence(user: AuthUser, id: string, dto: any) {
    const geofence: any = await this.geofences.findOne({ _id: id, companyId: user.companyId });
    if (!geofence) throw new NotFoundException('Geofence not found');
    assertResourceBranch(user, geofence.branchId);
    for (const key of ['name', 'type', 'alertOnEnter', 'alertOnExit', 'active']) {
      if (dto?.[key] !== undefined) geofence[key] = dto[key];
    }
    for (const key of ['centerLat', 'centerLng', 'radiusM']) {
      if (dto?.[key] !== undefined) geofence[key] = Number(dto[key]);
    }
    if (Array.isArray(dto?.points)) geofence.points = dto.points.map((point: any) => ({ lat: Number(point.lat), lng: Number(point.lng) }));
    await geofence.save();
    return geofence;
  }

  async deleteGeofence(user: AuthUser, id: string) {
    const geofence: any = await this.geofences.findOne({ _id: id, companyId: user.companyId });
    if (!geofence) throw new NotFoundException('Geofence not found');
    assertResourceBranch(user, geofence.branchId);
    await geofence.deleteOne();
    return { success: true };
  }

  private distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number) {
    const r = 6371000;
    const toRad = (value: number) => (value * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  private inPolygon(lat: number, lng: number, points: Array<{ lat: number; lng: number }>) {
    if (!points.length) return false;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const xi = points[i].lng;
      const yi = points[i].lat;
      const xj = points[j].lng;
      const yj = points[j].lat;
      const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  private geofenceContains(geofence: any, lat: number, lng: number) {
    if (geofence.type === 'polygon') return this.inPolygon(lat, lng, geofence.points || []);
    if (geofence.centerLat === undefined || geofence.centerLng === undefined) return false;
    return this.distanceMeters(lat, lng, geofence.centerLat, geofence.centerLng) <= Number(geofence.radiusM || 0);
  }

  private async raiseTelemetryAlert(input: {
    companyId: string;
    branchId?: string;
    vehicleId: string;
    deviceId?: string;
    type: string;
    severity?: string;
    message: string;
    at: Date;
    lat?: number;
    lng?: number;
    metadata?: Record<string, any>;
  }) {
    const recent = await this.telematicsAlerts.findOne({
      companyId: input.companyId,
      vehicleId: input.vehicleId,
      type: input.type,
      status: 'open',
      at: { $gte: new Date(input.at.getTime() - 30 * 60_000) },
    }).lean();
    if (recent) return null;
    return this.telematicsAlerts.create({
      companyId: input.companyId,
      branchId: input.branchId,
      vehicleId: input.vehicleId,
      deviceId: input.deviceId,
      type: input.type,
      severity: input.severity || 'warning',
      message: input.message,
      at: input.at,
      lat: input.lat,
      lng: input.lng,
      status: 'open',
      metadata: input.metadata || {},
    });
  }

  private async evaluateTelemetry(
    companyId: string,
    vehicle: any,
    position: any,
    previous: any,
    device?: any,
  ) {
    const rule: any = await this.telematicsRules.findOne({
      companyId,
      active: true,
      $or: [
        ...(vehicle.branchId ? [{ branchId: String(vehicle.branchId) }] : []),
        { branchId: { $exists: false } },
        { branchId: null },
      ],
    }).sort({ branchId: -1 }).lean();
    const threshold = Number(device?.metadata?.overspeedKph || rule?.overspeedKph || process.env.TELEMETRY_OVERSPEED_KPH || 80);
    const idleMinutes = Number(rule?.idleMinutes || 10);
    const fuelDropPct = Number(rule?.fuelDropPct || 15);
    if (Number(position.speedKph || 0) > threshold) {
      await this.raiseTelemetryAlert({
        companyId, branchId: vehicle.branchId, vehicleId: String(vehicle._id),
        deviceId: device?.deviceId, type: 'overspeed', severity: 'critical',
        message: `Overspeed ${Number(position.speedKph).toFixed(0)} km/h exceeds ${threshold} km/h`,
        at: position.at, lat: position.lat, lng: position.lng,
      });
    }
    if (
      previous && position.ignition && previous.ignition &&
      Number(position.speedKph || 0) <= 2 && Number(previous.speedKph || 0) <= 2 &&
      new Date(position.at).getTime() - new Date(previous.at).getTime() >= idleMinutes * 60_000
    ) {
      await this.raiseTelemetryAlert({
        companyId, branchId: vehicle.branchId, vehicleId: String(vehicle._id),
        deviceId: device?.deviceId, type: 'idle', severity: 'warning',
        message: 'Vehicle idle with ignition on for 10+ minutes',
        at: position.at, lat: position.lat, lng: position.lng,
      });
    }
    if (
      previous?.fuelLevelPct !== undefined && position.fuelLevelPct !== undefined &&
      Number(previous.fuelLevelPct) - Number(position.fuelLevelPct) >= fuelDropPct
    ) {
      await this.raiseTelemetryAlert({
        companyId, branchId: vehicle.branchId, vehicleId: String(vehicle._id),
        deviceId: device?.deviceId, type: 'fuel_drop', severity: 'warning',
        message: `Fuel level dropped from ${previous.fuelLevelPct}% to ${position.fuelLevelPct}%`,
        at: position.at, lat: position.lat, lng: position.lng,
      });
    }
    if (position.lat === undefined || position.lng === undefined || rule?.geofenceAlerts === false) return;
    const fences = await this.geofences.find({ companyId, active: true }).lean();
    for (const fence of fences) {
      const nowInside = this.geofenceContains(fence, Number(position.lat), Number(position.lng));
      const beforeInside = previous?.lat !== undefined && previous?.lng !== undefined
        ? this.geofenceContains(fence, Number(previous.lat), Number(previous.lng))
        : null;
      if (beforeInside === null) continue;
      if (!beforeInside && nowInside && fence.alertOnEnter) {
        await this.raiseTelemetryAlert({
          companyId, branchId: vehicle.branchId, vehicleId: String(vehicle._id),
          deviceId: device?.deviceId, type: 'geofence_enter', severity: 'info',
          message: `Entered geofence ${fence.name}`, at: position.at, lat: position.lat, lng: position.lng,
          metadata: { geofenceId: String(fence._id) },
        });
      }
      if (beforeInside && !nowInside && fence.alertOnExit) {
        await this.raiseTelemetryAlert({
          companyId, branchId: vehicle.branchId, vehicleId: String(vehicle._id),
          deviceId: device?.deviceId, type: 'geofence_exit', severity: 'warning',
          message: `Exited geofence ${fence.name}`, at: position.at, lat: position.lat, lng: position.lng,
          metadata: { geofenceId: String(fence._id) },
        });
      }
    }
  }

  private async persistTelemetry(companyId: string, vehicle: any, dto: any, device?: any) {
    const at = dateOr(dto?.at, new Date());
    const previous: any = await this.positions.findOne({
      companyId,
      vehicleId: String(vehicle._id),
    }).sort({ at: -1 }).lean();
    const position = await this.positions.create({
      companyId,
      branchId: vehicle.branchId,
      vehicleId: String(vehicle._id),
      at,
      provider: dto?.provider ? String(dto.provider).slice(0, 40) : device?.protocol || 'webhook',
      lat: dto?.lat !== undefined ? Number(dto.lat) : undefined,
      lng: dto?.lng !== undefined ? Number(dto.lng) : undefined,
      speedKph: num(dto?.speedKph),
      odometer: num(dto?.odometer),
      engineHours: num(dto?.engineHours),
      fuelLevelPct: dto?.fuelLevelPct !== undefined ? Math.max(0, Math.min(100, Number(dto.fuelLevelPct))) : undefined,
      fuelLitres: dto?.fuelLitres !== undefined ? Math.max(0, Number(dto.fuelLitres)) : undefined,
      ignition: Boolean(dto?.ignition),
      raw: dto?.raw && typeof dto.raw === 'object' ? dto.raw : undefined,
    });
    const currentKm = num(vehicle.currentKm);
    const currentHours = num(vehicle.engineHours);
    await this.vehicles.updateOne(
      { _id: vehicle._id, companyId },
      {
        $set: {
          'telematics.provider': position.provider,
          'telematics.lastSeen': at,
          'telematics.ignition': position.ignition,
          'telematics.speedKph': position.speedKph,
          'telematics.fuelLevelPct': position.fuelLevelPct,
          'telematics.lastPosition': { lat: position.lat, lng: position.lng, at },
          ...(position.odometer > currentKm ? { currentKm: position.odometer } : {}),
          ...(position.engineHours > currentHours ? { engineHours: position.engineHours } : {}),
        },
      },
    );
    await this.evaluateTelemetry(companyId, vehicle, position, previous, device);
    return position;
  }

  async ingestTelematics(user: AuthUser, dto: any) {
    const vehicle: any = await this.vehicle(user, dto?.vehicleId);
    return this.persistTelemetry(user.companyId, vehicle, dto);
  }

  async ingestDeviceTelematics(dto: any) {
    const deviceId = String(dto?.deviceId || '').trim();
    const token = String(dto?.token || '');
    if (!deviceId || !token) throw new ForbiddenException('deviceId and token are required');
    const device: any = await this.telematicsDevices.findOne({ deviceId, status: 'active' });
    if (!device || !this.telematicsSecretMatches(device.secretHash, token)) {
      throw new ForbiddenException('Invalid device credentials');
    }
    const vehicle: any = await this.vehicles.findOne({ _id: device.vehicleId, companyId: device.companyId }).lean();
    if (!vehicle) throw new NotFoundException('Device vehicle not found');
    let records;
    try {
      records = normalizeTelematicsPayload(dto);
    } catch (err: any) {
      throw new BadRequestException(String(err?.message || 'Invalid telemetry payload').slice(0, 200));
    }
    device.lastSeenAt = new Date();
    await device.save();
    const normalized = records[0];
    return this.persistTelemetry(
      device.companyId,
      vehicle,
      { ...normalized, provider: device.provider || device.protocol },
      device,
    );
  }

  async listTelematics(user: AuthUser, vehicleId: string) {
    await this.vehicle(user, vehicleId);
    return this.positions.find({ companyId: user.companyId, vehicleId }).sort({ at: -1 }).limit(500).lean();
  }

  async telematicsReplay(user: AuthUser, vehicleId: string, q: any = {}) {
    await this.vehicle(user, vehicleId);
    const to = dateOr(q.to, new Date())!;
    const from = dateOr(q.from, new Date(to.getTime() - 24 * 3600_000))!;
    const positions = await this.positions.find({
      companyId: user.companyId,
      vehicleId,
      at: { $gte: from, $lte: to },
    }).sort({ at: 1 }).limit(5000).lean();
    const distances = positions.slice(1).map((row: any, index: number) => {
      const prev: any = positions[index];
      if (row.lat === undefined || prev.lat === undefined) return 0;
      return this.distanceMeters(Number(prev.lat), Number(prev.lng), Number(row.lat), Number(row.lng));
    });
    return { from, to, positions, distanceKm: Math.round(distances.reduce((sum, value) => sum + value, 0) / 100) / 10 };
  }

  async listTelematicsAlerts(user: AuthUser, q: any = {}) {
    const filter = this.scope({ companyId: user.companyId }, user, q);
    if (q.vehicleId) filter.vehicleId = String(q.vehicleId);
    if (q.status) filter.status = String(q.status);
    if (q.type) filter.type = String(q.type);
    return this.telematicsAlerts.find(filter).sort({ at: -1 }).limit(Math.min(Number(q.limit) || 200, 500)).lean();
  }

  async updateTelematicsAlert(user: AuthUser, id: string, dto: { status?: string }) {
    const alert: any = await this.telematicsAlerts.findOne({ _id: id, companyId: user.companyId });
    if (!alert) throw new NotFoundException('Telematics alert not found');
    assertResourceBranch(user, alert.branchId);
    if (dto?.status === 'acknowledged') {
      alert.status = 'acknowledged';
      alert.acknowledgedBy = user.sub;
      alert.acknowledgedAt = new Date();
    } else if (dto?.status === 'resolved') {
      alert.status = 'resolved';
      alert.resolvedBy = user.sub;
      alert.resolvedAt = new Date();
    }
    await alert.save();
    return alert;
  }

  async liveTelematicsMap(user: AuthUser, q: any = {}) {
    let branchId: string | undefined;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      branchId = String(q.branchId);
    }
    const latest = await this.positions.aggregate([
      { $match: { companyId: user.companyId } },
      { $sort: { at: -1 } },
      { $group: { _id: '$vehicleId', row: { $first: '$$ROOT' } } },
    ]);
    const vehicleIds = latest.map((row) => row._id);
    const vehicles = await this.vehicles.find({
      _id: { $in: vehicleIds },
      companyId: user.companyId,
      ...(branchId ? { branchId } : {}),
    }).select('registrationNumber make model status branchId telematics').lean();
    const allowedVehicleIds = new Set(vehicles.map((vehicle: any) => String(vehicle._id)));
    const visibleLatest = latest.filter((row) => allowedVehicleIds.has(String(row._id)));
    const byId = new Map(vehicles.map((vehicle: any) => [String(vehicle._id), vehicle]));
    const alerts = await this.telematicsAlerts.aggregate([
      { $match: { companyId: user.companyId, status: 'open' } },
      { $group: { _id: '$vehicleId', count: { $sum: 1 } } },
    ]);
    const alertCounts = new Map(alerts.map((row: any) => [String(row._id), row.count]));
    return {
      generatedAt: new Date().toISOString(),
      retentionDays: 180,
      positions: visibleLatest.map((row) => {
        const vehicle: any = byId.get(String(row._id));
        return {
          vehicleId: String(row._id),
          registrationNumber: vehicle?.registrationNumber,
          name: vehicle ? [vehicle.make, vehicle.model].filter(Boolean).join(' ') : undefined,
          status: vehicle?.status,
          branchId: vehicle?.branchId,
          openAlerts: alertCounts.get(String(row._id)) || 0,
          ...row.row,
        };
      }),
    };
  }

  async telematicsScores(user: AuthUser, q: any = {}) {
    const days = Math.max(1, Math.min(90, Number(q.days) || 30));
    const from = new Date(Date.now() - days * 86400000);
    const alerts: any[] = await this.telematicsAlerts.find({ companyId: user.companyId, at: { $gte: from } }).lean();
    const vehicles: any[] = await this.vehicles.find({ companyId: user.companyId }).select('registrationNumber').lean();
    const vehicleScores = new Map<string, any>();
    for (const vehicle of vehicles) {
      vehicleScores.set(String(vehicle._id), {
        vehicleId: String(vehicle._id),
        registrationNumber: vehicle.registrationNumber,
        score: 100,
        alerts: { total: 0, overspeed: 0, idle: 0, geofence: 0, fuelDrop: 0, immobilizer: 0 },
      });
    }
    for (const alert of alerts) {
      const row = vehicleScores.get(String(alert.vehicleId));
      if (!row) continue;
      row.alerts.total += 1;
      if (alert.type === 'overspeed') row.alerts.overspeed += 1;
      else if (alert.type === 'idle') row.alerts.idle += 1;
      else if (String(alert.type).startsWith('geofence')) row.alerts.geofence += 1;
      else if (alert.type === 'fuel_drop') row.alerts.fuelDrop += 1;
      else if (alert.type === 'immobilizer') row.alerts.immobilizer += 1;
    }
    for (const row of vehicleScores.values()) {
      row.score = Math.max(0, 100 - row.alerts.overspeed * 5 - row.alerts.idle * 2 - row.alerts.geofence * 3 - row.alerts.fuelDrop * 4 - row.alerts.immobilizer * 10);
    }
    const bookings: any[] = await this.vehicles.db.collection('bookings').find({
      companyId: user.companyId,
      driverId: { $exists: true, $ne: null },
      createdAt: { $gte: from },
    }).project({ driverId: 1, vehicleId: 1 }).limit(5000).toArray();
    const driverMap = new Map<string, { driverId: string; vehicles: Set<string> }>();
    for (const booking of bookings) {
      const key = String(booking.driverId);
      const row = driverMap.get(key) || { driverId: key, vehicles: new Set<string>() };
      if (booking.vehicleId) row.vehicles.add(String(booking.vehicleId));
      driverMap.set(key, row);
    }
    const driverScores = [...driverMap.values()].map((row) => {
      const scores = [...row.vehicles].map((vehicleId) => vehicleScores.get(vehicleId)?.score).filter((value): value is number => Number.isFinite(value));
      return {
        driverId: row.driverId,
        vehicles: [...row.vehicles],
        score: scores.length ? Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length) : 100,
        basis: scores.length ? 'assigned vehicle telematics score' : 'no telematics-linked trips',
      };
    });
    return { days, from, vehicles: [...vehicleScores.values()].sort((a, b) => a.score - b.score), drivers: driverScores };
  }

  async sendImmobilizerCommand(
    user: AuthUser,
    vehicleId: string,
    dto: { command?: 'immobilize' | 'restore'; reason?: string; confirm?: string },
  ) {
    const vehicle: any = await this.vehicle(user, vehicleId, true);
    const command = dto?.command === 'restore' ? 'restore' : 'immobilize';
    const expectedConfirm = command === 'immobilize' ? 'IMMOBILIZE' : 'RESTORE';
    if (String(dto?.confirm || '').trim().toUpperCase() !== expectedConfirm) {
      throw new BadRequestException(`Type ${expectedConfirm} to confirm the ${command} command`);
    }
    const reasonRaw = String(dto?.reason || '').trim();
    if (reasonRaw.length < 5) {
      throw new BadRequestException('A reason of at least 5 characters is required for remote engine control');
    }
    const reason = reasonRaw.slice(0, 500);
    const device: any = await this.telematicsDevices
      .findOne({
        companyId: user.companyId,
        vehicleId: String(vehicle._id),
        status: 'active',
      })
      .lean();
    if (!device) {
      throw new BadRequestException('No active telematics device is linked to this vehicle');
    }
    if (command === 'immobilize') {
      const latest: any = await this.positions
        .findOne({ companyId: user.companyId, vehicleId: String(vehicle._id) })
        .sort({ at: -1 })
        .lean();
      if (
        latest &&
        Number(latest.speedKph || 0) > 5 &&
        Date.now() - new Date(latest.at).getTime() <= 10 * 60_000
      ) {
        throw new BadRequestException(
          `Vehicle is moving (${Number(latest.speedKph).toFixed(0)} km/h reported ${new Date(latest.at).toLocaleString()}); remote immobilization is blocked while moving`,
        );
      }
    }
    const pending: any = await this.telematicsCommands
      .findOne({
        companyId: user.companyId,
        vehicleId: String(vehicle._id),
        status: { $in: ['queued', 'sent'] },
      })
      .lean();
    if (pending) {
      throw new BadRequestException(
        `A remote engine command (${pending.command}) is already pending for this vehicle`,
      );
    }
    const record: any = await this.telematicsCommands.create({
      companyId: user.companyId,
      vehicleId: String(vehicle._id),
      deviceId: device.deviceId,
      command,
      status: 'queued',
      reason: reason.slice(0, 500),
      requestedBy: user.sub,
      metadata: { protocol: device.protocol, provider: device.provider },
    });
    let dispatch: { sent: boolean; reference?: string; error?: string };
    try {
      dispatch = await this.telematicsAdapter.dispatchCommand(device, record);
    } catch (err: any) {
      dispatch = { sent: false, error: String(err?.message || 'Command dispatch failed').slice(0, 300) };
    }
    record.status = dispatch.sent ? 'sent' : 'failed';
    record.providerReference = dispatch.reference;
    record.metadata = {
      ...(record.metadata || {}),
      dispatchedAt: new Date(),
      dispatchError: dispatch.sent ? undefined : dispatch.error,
      awaitingDeviceAck: dispatch.sent,
    };
    await record.save();
    const alertMessage = dispatch.sent
      ? `Immobilizer ${command} command sent to tracker; awaiting device confirmation`
      : `Immobilizer ${command} command could not be delivered: ${dispatch.error || 'adapter error'}`;
    await this.telematicsAlerts.create({
      companyId: user.companyId,
      branchId: vehicle.branchId,
      vehicleId: String(vehicle._id),
      deviceId: device.deviceId,
      type: 'immobilizer',
      severity: command === 'immobilize' ? 'critical' : 'info',
      message: alertMessage,
      at: new Date(),
      status: 'open',
      metadata: { commandId: String(record._id), delivered: dispatch.sent },
    });
    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: `telematics.immobilizer.${command}`,
      entity: 'telematicsCommand',
      entityId: String(record._id),
      after: {
        vehicleId,
        reason: record.reason,
        delivered: dispatch.sent,
        providerReference: dispatch.reference,
        error: dispatch.error,
        protocol: device.protocol,
      },
    });
    return {
      success: dispatch.sent,
      delivered: dispatch.sent,
      command: record,
      message: dispatch.sent
        ? 'Command sent to the tracker. The vehicle state changes only after the device acknowledges it.'
        : `Command was not delivered: ${dispatch.error || 'provider adapter unavailable'}`,
    };
  }

  async acknowledgeTelematicsCommand(dto: {
    commandId?: string;
    deviceId?: string;
    token?: string;
    status?: 'acknowledged' | 'failed';
    detail?: string;
  }) {
    const commandId = String(dto?.commandId || '').trim();
    const deviceId = String(dto?.deviceId || '').trim();
    const token = String(dto?.token || '');
    if (!commandId || !deviceId || !token) {
      throw new ForbiddenException('commandId, deviceId and token are required');
    }
    const command: any = await this.telematicsCommands.findById(commandId).catch(() => null);
    if (!command) throw new NotFoundException('Telematics command not found');
    const device: any = await this.telematicsDevices.findOne({
      companyId: command.companyId,
      deviceId,
      status: 'active',
    });
    if (!device || !this.telematicsSecretMatches(device.secretHash, token)) {
      throw new ForbiddenException('Invalid device credentials');
    }
    if (command.deviceId && String(command.deviceId) !== deviceId) {
      throw new ForbiddenException('Command does not belong to this device');
    }
    const nextStatus = dto?.status === 'failed' ? 'failed' : 'acknowledged';
    if (command.status === 'acknowledged' && nextStatus === 'acknowledged') return command;
    if (!['queued', 'sent'].includes(String(command.status))) {
      throw new BadRequestException(`Command is already ${command.status}`);
    }
    const now = new Date();
    command.status = nextStatus;
    command.metadata = {
      ...(command.metadata || {}),
      awaitingDeviceAck: false,
      ackDetail: dto?.detail ? String(dto.detail).slice(0, 500) : undefined,
      ackAt: now,
    };
    if (nextStatus === 'acknowledged') command.acknowledgedAt = now;
    await command.save();
    await this.telematicsAlerts.updateMany(
      {
        companyId: command.companyId,
        vehicleId: command.vehicleId,
        type: 'immobilizer',
        'metadata.commandId': String(command._id),
      },
      {
        $set: {
          message:
            nextStatus === 'acknowledged'
              ? `Immobilizer ${command.command} confirmed by device`
              : `Immobilizer ${command.command} failed on device`,
          ...(nextStatus === 'acknowledged'
            ? { status: 'resolved', resolvedAt: now, resolvedBy: `device:${deviceId}` }
            : {}),
        },
      },
    );
    await this.auditLog.write({
      companyId: command.companyId,
      actorId: `device:${deviceId}`,
      action: `telematics.immobilizer.ack.${nextStatus}`,
      entity: 'telematicsCommand',
      entityId: String(command._id),
      after: { status: nextStatus, detail: dto?.detail ? String(dto.detail).slice(0, 200) : undefined },
    });
    return command;
  }

  async listTelematicsCommands(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.vehicleId) filter.vehicleId = String(q.vehicleId);
    if (q.status) filter.status = String(q.status);
    return this.telematicsCommands.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  }

  async telematicsStatus(user: AuthUser) {
    const [total, latest, devices, openAlerts, commands, pending, failed] = await Promise.all([
      this.positions.countDocuments({ companyId: user.companyId }),
      this.positions.findOne({ companyId: user.companyId }).sort({ at: -1 }).lean(),
      this.telematicsDevices.countDocuments({ companyId: user.companyId, status: 'active' }),
      this.telematicsAlerts.countDocuments({ companyId: user.companyId, status: 'open' }),
      this.telematicsCommands.countDocuments({ companyId: user.companyId, status: 'queued' }),
      this.telematicsCommands.countDocuments({ companyId: user.companyId, status: 'sent' }),
      this.telematicsCommands.countDocuments({ companyId: user.companyId, status: 'failed' }),
    ]);
    return {
      enabled: true,
      provider: 'multi-adapter',
      totalPositions: total,
      activeDevices: devices,
      openAlerts,
      queuedCommands: commands,
      awaitingAckCommands: pending,
      sentCommands: pending,
      failedCommands: failed,
      retentionDays: 180,
      lastIngestAt: latest?.at ?? null,
      lastVehicleId: latest?.vehicleId ?? null,
      adapters: this.telematicsAdapter.status(),
    };
  }
}
