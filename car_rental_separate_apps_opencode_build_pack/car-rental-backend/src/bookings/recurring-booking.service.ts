import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertResourceBranch } from '../common/utils/scope.util';
import { RecurringBooking, RecurringBookingDocument } from './schemas/recurring-booking.schema';
import { BookingsService } from './bookings.service';

@Injectable()
export class RecurringBookingService {
  constructor(
    @InjectModel(RecurringBooking.name) private series: Model<RecurringBookingDocument>,
    private bookings: BookingsService,
  ) {}

  list(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    applyBranchFence(filter, user);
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

  async generate(user: AuthUser, id: string) {
    const series: any = await this.series.findOne({ _id: id, companyId: user.companyId });
    if (!series) throw new NotFoundException('Recurring booking series not found');
    if (series.branchId) assertResourceBranch(user, series.branchId);
    if (series.status === 'cancelled') throw new BadRequestException('Series is cancelled');
    const generated: string[] = [];
    const conflicts: any[] = [];
    const remaining = Math.max(0, Number(series.count) - Number(series.generatedCount || 0));
    for (let i = 0; i < remaining; i += 1) {
      const occurrence = new Date(series.startAt);
      const step = Number(series.generatedCount || 0) + i;
      if (series.frequency === 'monthly') {
        occurrence.setMonth(occurrence.getMonth() + step * Number(series.interval || 1));
      } else {
        occurrence.setDate(occurrence.getDate() + step * 7 * Number(series.interval || 1));
      }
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
