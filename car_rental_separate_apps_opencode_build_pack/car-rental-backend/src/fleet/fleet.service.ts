import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { Vehicle, VehicleDocument } from './schemas/vehicle.schema';
import { Driver, DriverDocument } from './schemas/driver.schema';
import { Ride, RideDocument } from './schemas/ride.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { CreateDriverDto, CreateRideDto, CreateVehicleDto, RideActionDto } from './dto/fleet.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertSameCompany, branchFenceOr, toPaged } from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { EventsService } from '../events/events.service';

@Injectable()
export class FleetService {
  constructor(
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private drivers: Model<DriverDocument>,
    @InjectModel(Ride.name) private rides: Model<RideDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    private counters: CounterService,
    private events: EventsService,
  ) {}

  // ---- Vehicles ----
  createVehicle(user: AuthUser, dto: CreateVehicleDto) {
    if (dto.branchId) assertBranchAccess(user, dto.branchId);
    return this.vehicles.create({
      companyId: user.companyId,
      branchId: dto.branchId,
      ...dto,
      featureIds: dto.featureIds ?? [],
      status: 'Available',
    });
  }

  async listVehicles(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = q.status;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    if (q.search) filter.registrationNumber = new RegExp(q.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 100), 'i');
    const [items, total] = await Promise.all([
      this.vehicles.find(filter).skip((page - 1) * limit).limit(limit).lean(),
      this.vehicles.countDocuments(filter),
    ]);
    return toPaged(items, total, page, limit);
  }

  async setVehicleStatus(user: AuthUser, id: string, status: string) {
    const v: any = await this.vehicles.findById(id);
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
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
    v.maintenance = [...(v.maintenance ?? []), { ...entry, date: new Date() }];
    if (entry.setMaintenanceStatus) v.status = 'Maintenance';
    await v.save();
    return v;
  }

  async addDocument(user: AuthUser, id: string, doc: any) {
    const v: any = await this.vehicles.findById(id);
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
    v.documents = [...(v.documents ?? []), doc];
    await v.save();
    return v;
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
    this.assertDriverDates(dto);
    const tempPassword = `Driver@${Math.floor(1000 + Math.random() * 9000)}`;
    const driverUsername = `drv_${dto.phone.replace(/\D/g, '').slice(-10)}`;
    // Phase 5 harden: never persist plaintext temp password — return once only.
    const driver = await this.drivers.create({
      companyId: user.companyId,
      ...dto,
      branchIds: dto.branchIds ?? (dto.branchId ? [dto.branchId] : []),
      licenseExpiry: dto.licenseExpiry ? new Date(dto.licenseExpiry) : undefined,
      status: dto.status || 'Available',
      availability: dto.status ? dto.status === 'Available' : true,
      username: driverUsername,
    });

    return {
      success: true,
      driver,
      credentials: {
        username: driverUsername,
        temporaryPassword: tempPassword,
        phone: dto.phone,
        loginUrl: 'http://localhost:5173/auth/login',
      },
    };
  }

  async listDrivers(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = q.status;
    if (q.available === 'true') filter.availability = true;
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
    return this.drivers.find(filter).sort({ createdAt: -1 }).limit(100).lean();
  }

  async getDriverMe(user: AuthUser) {
    const filter: any = { companyId: user.companyId };
    const conds: any[] = [];
    if (user.email) conds.push({ email: user.email.toLowerCase() });
    if ((user as any).phone) conds.push({ phone: (user as any).phone });
    if ((user as any).sub) {
      // Check if user has driverId in user record or if sub matches
      conds.push({ _id: (user as any).sub });
    }
    if (conds.length) filter.$or = conds;
    const d: any = await this.drivers.findOne(filter).lean();
    if (!d) throw new NotFoundException('Driver record not found for current user');
    return d;
  }

  async updateDriverMe(user: AuthUser, dto: any) {
    const filter: any = { companyId: user.companyId };
    const conds: any[] = [];
    if (user.email) conds.push({ email: user.email.toLowerCase() });
    if ((user as any).phone) conds.push({ phone: (user as any).phone });
    if ((user as any).sub) conds.push({ _id: (user as any).sub });
    if (conds.length) filter.$or = conds;
    const d: any = await this.drivers.findOne(filter);
    if (!d) throw new NotFoundException('Driver record not found for current user');
    this.assertDriverDates(dto);
    if (dto.licenseExpiry) dto.licenseExpiry = new Date(dto.licenseExpiry);
    if (dto.status) {
      dto.availability = dto.status === 'Available';
    }
    Object.assign(d, dto);
    await d.save();
    return d;
  }

  async getDriver(user: AuthUser, id: string) {
    const d: any = await this.drivers.findById(id).lean();
    if (!d) throw new NotFoundException('Driver not found');
    assertSameCompany(user, d.companyId);
    return d;
  }

  async updateDriver(user: AuthUser, id: string, dto: any) {
    const d: any = await this.drivers.findById(id);
    if (!d) throw new NotFoundException('Driver not found');
    assertSameCompany(user, d.companyId);
    this.assertDriverDates(dto);
    if (dto.licenseExpiry) dto.licenseExpiry = new Date(dto.licenseExpiry);
    if (dto.status) {
      dto.availability = dto.status === 'Available';
    }
    Object.assign(d, dto);
    await d.save();
    return d;
  }

  async deleteDriver(user: AuthUser, id: string) {
    const d: any = await this.drivers.findById(id);
    if (!d) throw new NotFoundException('Driver not found');
    assertSameCompany(user, d.companyId);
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
    await d.save();
    return { success: true, message: 'Driver deleted successfully' };
  }

  eligibleDrivers(companyId: string, branchId?: string) {
    const filter: any = { companyId, status: 'Available', availability: true };
    if (branchId) filter.branchIds = branchId;
    return this.drivers.find(filter).limit(50).lean();
  }

  async setDriverStatus(user: AuthUser, id: string, status: string) {
    const d: any = await this.drivers.findById(id);
    if (!d) throw new NotFoundException('Driver not found');
    assertSameCompany(user, d.companyId);
    d.status = status;
    d.availability = status === 'Available';
    await d.save();
    return d;
  }

  // ---- Rides ----
  async createRide(user: AuthUser, dto: CreateRideDto) {
    const booking: any = await this.bookings.findById(dto.bookingId).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);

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
    const ride = await this.rides.findOne({
      companyId: user.companyId,
      bookingId,
    }).sort({ createdAt: -1 });
    return ride;
  }

  async rideAction(user: AuthUser, rideId: string, dto: RideActionDto) {
    const ride: any = await this.rides.findById(rideId);
    if (!ride) throw new NotFoundException('Ride not found');
    assertSameCompany(user, ride.companyId);
    const booking: any = ride.bookingId ? await this.bookings.findById(ride.bookingId) : null;

    const setBooking = async (status: string) => {
      if (booking) {
        booking.status = status;
        await booking.save();
      }
    };

    switch (dto.action) {
      case 'Accept':
        ride.status = 'Accepted';
        if (ride.driverId) await this.drivers.updateOne({ _id: ride.driverId }, { $set: { status: 'Assigned' } });
        if (booking && booking.status === 'Driver Assigned') await setBooking('Driver Accepted');
        this.events.publish('driver.accepted', ride.companyId, {
          rideId: String(ride._id), bookingId: ride.bookingId, driverId: ride.driverId,
        });
        break;
      case 'Reject':
        ride.status = 'Rejected';
        ride.rejectReason = dto.reason;
        if (booking && booking.status === 'Driver Assigned') await setBooking('Confirmed');
        break;
      case 'Arrived':
        ride.status = 'Arrived';
        ride.actualArrival = new Date();
        if (booking) await setBooking('Driver Arrived');
        this.events.publish('driver.arrived', ride.companyId, {
          rideId: String(ride._id), bookingId: ride.bookingId, driverId: ride.driverId,
        });
        break;
      case 'Start':
        if (ride.otp && dto.otp && dto.otp !== ride.otp) {
          throw new BadRequestException('Invalid ride OTP');
        }
        ride.status = 'Started';
        ride.startedAt = new Date();
        if (dto.startKm) ride.startKm = dto.startKm;
        if (ride.driverId) await this.drivers.updateOne({ _id: ride.driverId }, { $set: { status: 'On Trip' } });
        if (ride.vehicleId) await this.vehicles.updateOne({ _id: ride.vehicleId }, { $set: { status: 'On Trip' } });
        if (booking) {
          await setBooking('Ride Started');
          // immediately mark in-progress for dispatch simplicity
          booking.status = 'Ride In Progress';
          await booking.save();
          ride.status = 'Started';
        }
        this.events.publish('ride.started', ride.companyId, {
          rideId: String(ride._id), bookingId: ride.bookingId, driverId: ride.driverId,
        });
        break;
      case 'Complete':
        ride.status = 'Completed';
        ride.endedAt = new Date();
        if (dto.endKm) ride.endKm = dto.endKm;
        if (ride.startKm && ride.endKm) ride.extraKm = Math.max(0, ride.endKm - ride.startKm);
        ride.toll = dto.toll ?? ride.toll;
        ride.parking = dto.parking ?? ride.parking;
        ride.waitingMinutes = dto.waitingMinutes ?? ride.waitingMinutes;
        ride.notes = dto.notes ?? ride.notes;
        if (ride.driverId) await this.drivers.updateOne({ _id: ride.driverId }, { $set: { status: 'Available' } });
        if (ride.vehicleId) {
          const v: any = await this.vehicles.findById(ride.vehicleId).lean();
          await this.vehicles.updateOne({ _id: ride.vehicleId }, { $set: { status: 'Available', currentKm: ride.endKm ?? v?.currentKm } });
        }
        if (booking) await setBooking('Completed');
        break;
      default:
        throw new BadRequestException('Unknown action');
    }
    await ride.save();
    if (ride.status === 'Completed') {
      this.events.publish('ride.completed', ride.companyId, {
        rideId: String(ride._id), bookingId: ride.bookingId, driverId: ride.driverId,
        summary: `Ride ${ride.rideNumber} completed`,
      });
    }
    return ride;
  }

  async dispatchBoard(user: AuthUser) {
    const bookings = await this.bookings
      .find({ companyId: user.companyId, status: { $in: ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress', 'Completed'] } })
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

  async deleteVehicle(user: AuthUser, id: string) {
    const v: any = await this.vehicles.findById(id);
    if (!v) throw new NotFoundException('Vehicle not found');
    assertSameCompany(user, v.companyId);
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
    await v.save();
    return { success: true, message: 'Vehicle retired successfully' };
  }
}
