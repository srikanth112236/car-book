import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertResourceBranch } from '../common/utils/scope.util';
import { RecurringBooking, RecurringBookingDocument } from './schemas/recurring-booking.schema';
import { BookingsService } from './bookings.service';
import {
  isStaffRouteSeries,
  nextOccurrenceForSeries,
  occurrenceForSeries,
  seriesManifest,
  seriesStops,
} from './staff-route-roster';

@Injectable()
export class RecurringBookingService {
  constructor(
    @InjectModel(RecurringBooking.name) private series: Model<RecurringBookingDocument>,
    private bookings: BookingsService,
  ) {}

  private branchFilter(user: AuthUser, branchId?: string): Record<string, any> {
    const filter: any = { companyId: user.companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      filter.branchId = String(branchId);
    } else {
      applyBranchFence(filter, user);
    }
    return filter;
  }

  list(user: AuthUser, q: any = {}) {
    const filter = this.branchFilter(user, q.branchId);
    if (q.status) filter.status = String(q.status);
    return this.series.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }

  async create(user: AuthUser, dto: any) {
    const name = String(dto?.name || '').trim();
    if (!name) throw new BadRequestException('Series name is required');
    const frequency = String(dto?.frequency || 'weekly');
    if (!['weekly', 'monthly'].includes(frequency)) throw new BadRequestException('frequency must be weekly or monthly');
    const startAt = new Date(dto?.startAt || dto?.template?.scheduledAt);
    if (Number.isNaN(startAt.getTime())) throw new BadRequestException('A valid startAt is required');
    if (!dto?.template || typeof dto.template !== 'object') {
      throw new BadRequestException('A booking template is required');
    }
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    const series = await this.series.create({
      companyId: user.companyId,
      branchId,
      name: name.slice(0, 160),
      frequency,
      interval: Math.max(1, Math.min(12, Number(dto.interval) || 1)),
      count: Math.max(1, Math.min(52, Number(dto.count) || 12)),
      startAt,
      template: dto.template,
      status: 'active',
      createdBy: user.sub,
    });
    if (dto?.generateNow !== false) {
      return this.generate(user, String(series._id));
    }
    return series;
  }

  /** Edit metadata / future occurrences; existing generated bookings are untouched. */
  async update(user: AuthUser, id: string, dto: any = {}) {
    const series: any = await this.series.findOne({ _id: id, companyId: user.companyId });
    if (!series) throw new NotFoundException('Recurring booking series not found');
    if (series.branchId) assertResourceBranch(user, series.branchId);
    if (series.status === 'cancelled' && dto?.status !== undefined) {
      throw new BadRequestException('A cancelled series cannot be reopened');
    }
    if (dto?.name !== undefined) {
      const name = String(dto.name ?? '').trim();
      if (!name) throw new BadRequestException('Series name is required');
      series.name = name.slice(0, 160);
    }
    if (dto?.frequency !== undefined) {
      const frequency = String(dto.frequency);
      if (!['weekly', 'monthly'].includes(frequency)) {
        throw new BadRequestException('frequency must be weekly or monthly');
      }
      series.frequency = frequency;
    }
    if (dto?.interval !== undefined) {
      const interval = Number(dto.interval);
      if (!Number.isFinite(interval) || interval < 1 || interval > 12) {
        throw new BadRequestException('interval must be between 1 and 12');
      }
      series.interval = Math.floor(interval);
    }
    if (dto?.count !== undefined) {
      const count = Number(dto.count);
      if (!Number.isFinite(count) || count < 1 || count > 52) {
        throw new BadRequestException('count must be between 1 and 52');
      }
      const generated = Number(series.generatedCount || 0);
      if (Math.floor(count) < generated) {
        throw new BadRequestException(
          `count cannot be less than already generated occurrences (${generated})`,
        );
      }
      series.count = Math.floor(count);
    }
    if (dto?.startAt !== undefined) {
      const startAt = new Date(dto.startAt);
      if (Number.isNaN(startAt.getTime())) throw new BadRequestException('A valid startAt is required');
      series.startAt = startAt;
    }
    if (dto?.template !== undefined) {
      if (!dto.template || typeof dto.template !== 'object' || Array.isArray(dto.template)) {
        throw new BadRequestException('A booking template is required');
      }
      series.template = dto.template;
    }
    if (dto?.status !== undefined) {
      const status = String(dto.status);
      if (!['active', 'paused'].includes(status)) {
        throw new BadRequestException('status must be active or paused');
      }
      if (series.status === 'cancelled') throw new BadRequestException('Series is cancelled');
      series.status = status;
    }
    await series.save();
    return series;
  }

  async generate(user: AuthUser, id: string) {
    const series: any = await this.series.findOne({ _id: id, companyId: user.companyId });
    if (!series) throw new NotFoundException('Recurring booking series not found');
    if (series.branchId) assertResourceBranch(user, series.branchId);
    if (series.status === 'cancelled') throw new BadRequestException('Series is cancelled');
    if (series.status === 'paused') throw new BadRequestException('Series is paused');
    const generated: string[] = [];
    const conflicts: any[] = [];
    const remaining = Math.max(0, Number(series.count) - Number(series.generatedCount || 0));
    for (let i = 0; i < remaining; i += 1) {
      const step = Number(series.generatedCount || 0) + i;
      const occurrence = occurrenceForSeries(series, step);
      try {
        const booking: any = await this.bookings.createBooking(user, {
          ...(series.template || {}),
          scheduledAt: occurrence,
          branchId: series.branchId,
        });
        generated.push(String(booking?._id || booking?.id || ''));
      } catch (err: any) {
        conflicts.push({
          scheduledAt: occurrence,
          message: String(err?.response?.message || err?.message || err).slice(0, 500),
        });
      }
    }
    series.generatedBookingIds = [...(series.generatedBookingIds || []), ...generated];
    series.generatedCount = Number(series.generatedCount || 0) + generated.length;
    series.lastRunAt = new Date();
    series.lastError = conflicts.length ? `${conflicts.length} occurrence(s) conflicted` : undefined;
    await series.save();
    return { series, generated, conflicts };
  }

  /**
   * Staff route roster: staff-transport series with their generated trips,
   * schedule, route stops, manifest counts and assignment state.
   */
  async roster(user: AuthUser, q: any = {}) {
    const filter = this.branchFilter(user, q.branchId);
    const rows: any[] = await this.series.find(filter).sort({ createdAt: -1 }).limit(500).lean();
    const statusFilter = q.status ? String(q.status) : '';
    const from = q.from ? new Date(q.from) : null;
    const to = q.to ? new Date(q.to) : null;
    const staffSeries = (rows || []).filter(
      (series) =>
        isStaffRouteSeries(series) && (!statusFilter || String(series.status || 'active') === statusFilter),
    );
    const rosterSeries = [];
    for (const series of staffSeries) {
      const ids = Array.isArray(series.generatedBookingIds)
        ? series.generatedBookingIds.map(String)
        : [];
      const fetched: any[] = [];
      for (const bookingId of ids.slice(-100)) {
        try {
          const booking = await this.bookings.getBooking(user, bookingId);
          if (booking) fetched.push(booking);
        } catch {
          /* generated booking deleted or out of branch scope */
        }
      }
      let bookings = fetched.map((booking: any) => {
        const manifest = Array.isArray(booking.manifest) ? booking.manifest : [];
        const passengersDeclared = Number(booking.trip?.passengers || 0) || 0;
        const vehicleAssigned = Boolean(booking.vehicleId);
        const driverAssigned = Boolean(booking.driverId);
        return {
          _id: String(booking._id),
          bookingNumber: String(booking.bookingNumber || ''),
          status: String(booking.status || ''),
          scheduledAt: booking.scheduledAt || null,
          pickup: booking.trip?.pickup ?? null,
          drop: booking.trip?.drop ?? null,
          routeName: booking.trip?.routeName ?? null,
          passengers: passengersDeclared || manifest.length,
          manifestCount: manifest.length,
          stopsCount: Array.isArray(booking.stops) ? booking.stops.length : 0,
          vehicleId: booking.vehicleId ? String(booking.vehicleId) : null,
          vehiclePlate: booking.vehicle?.registrationNumber ?? null,
          driverId: booking.driverId ? String(booking.driverId) : null,
          driverName: booking.driver?.name ?? null,
          customerId: booking.customerId ? String(booking.customerId) : null,
          customerName: booking.customer?.name ?? null,
          assignmentState:
            vehicleAssigned && driverAssigned
              ? 'assigned'
              : vehicleAssigned || driverAssigned
                ? 'partial'
                : 'unassigned',
        };
      });
      if (from && !Number.isNaN(from.getTime())) {
        bookings = bookings.filter(
          (booking) => booking.scheduledAt && new Date(booking.scheduledAt) >= from,
        );
      }
      if (to && !Number.isNaN(to.getTime())) {
        bookings = bookings.filter(
          (booking) => booking.scheduledAt && new Date(booking.scheduledAt) <= to,
        );
      }
      bookings.sort(
        (a, b) =>
          new Date(String(a.scheduledAt || 0)).getTime() -
          new Date(String(b.scheduledAt || 0)).getTime(),
      );
      const template = series.template || {};
      const stops = seriesStops(series);
      const manifest = seriesManifest(series);
      rosterSeries.push({
        _id: String(series._id),
        branchId: series.branchId ?? null,
        name: String(series.name || ''),
        status: String(series.status || 'active'),
        frequency: String(series.frequency || 'weekly'),
        interval: Number(series.interval || 1),
        count: Number(series.count || 0),
        generatedCount: Number(series.generatedCount || 0),
        startAt: series.startAt || null,
        lastRunAt: series.lastRunAt ?? null,
        lastError: series.lastError ?? null,
        nextRunAt: nextOccurrenceForSeries(series),
        routeName: String(template.trip?.routeName || series.name || ''),
        pickup: String(template.trip?.pickup || ''),
        drop: String(template.trip?.drop || ''),
        stops,
        manifest,
        manifestCount: manifest.length,
        assetClass: String(template.assetClass || 'bus'),
        rentalModel: String(template.rentalModel || ''),
        tripType: String(template.tripType || ''),
        packageId: template.packageId ?? null,
        customerId: template.customerId ?? null,
        template,
        bookings,
      });
    }
    const allBookings = rosterSeries.flatMap((series) => series.bookings);
    return {
      generatedAt: new Date().toISOString(),
      series: rosterSeries,
      totals: {
        series: rosterSeries.length,
        active: rosterSeries.filter((series) => series.status === 'active').length,
        paused: rosterSeries.filter((series) => series.status === 'paused').length,
        cancelled: rosterSeries.filter((series) => series.status === 'cancelled').length,
        bookings: allBookings.length,
        unassignedBookings: allBookings.filter((booking) => booking.assignmentState === 'unassigned')
          .length,
      },
    };
  }

  async materializeDue(companyId: string) {
    const rows: any[] = await this.series.find({ companyId, status: 'active' }).limit(200).lean();
    let generated = 0;
    const conflicts: any[] = [];
    for (const series of rows) {
      if (Number(series.generatedCount || 0) >= Number(series.count || 0)) continue;
      const user = {
        sub: 'scheduler',
        email: 'scheduler@system.local',
        companyId,
        branchIds: [],
        allBranches: true,
        roleIds: [],
        permissions: ['bookings.create'],
        isTenantAdmin: true,
      } as AuthUser;
      try {
        const result = await this.generate(user, String(series._id));
        generated += result.generated?.length || 0;
        if (result.conflicts?.length) conflicts.push(...result.conflicts);
      } catch (err: any) {
        conflicts.push({ seriesId: String(series._id), message: String(err?.message || err).slice(0, 300) });
      }
    }
    return { success: true, generated, conflicts };
  }

  async cancel(user: AuthUser, id: string) {
    const series: any = await this.series.findOne({ _id: id, companyId: user.companyId });
    if (!series) throw new NotFoundException('Recurring booking series not found');
    if (series.branchId) assertResourceBranch(user, series.branchId);
    series.status = 'cancelled';
    await series.save();
    return series;
  }
}
