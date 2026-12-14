import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertResourceBranch } from '../common/utils/scope.util';
import { WaitlistEntry, WaitlistEntryDocument } from './schemas/waitlist-entry.schema';
import { EventsService } from '../events/events.service';

@Injectable()
export class WaitlistService {
  constructor(
    @InjectModel(WaitlistEntry.name) private entries: Model<WaitlistEntryDocument>,
    private events: EventsService,
  ) {}

  async add(user: AuthUser, dto: any) {
    const customerName = String(dto?.customerName || '').trim();
    const fromAt = new Date(dto?.fromAt);
    const toAt = new Date(dto?.toAt);
    if (!customerName) throw new BadRequestException('customerName is required');
    if (Number.isNaN(fromAt.getTime()) || Number.isNaN(toAt.getTime()) || toAt <= fromAt) {
      throw new BadRequestException('A valid fromAt/toAt window is required');
    }
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    return this.entries.create({
      companyId: user.companyId,
      branchId,
      vehicleId: dto?.vehicleId ? String(dto.vehicleId) : undefined,
      assetClass: dto?.assetClass ? String(dto.assetClass) : undefined,
      customerId: dto?.customerId ? String(dto.customerId) : undefined,
      customerName: customerName.slice(0, 160),
      phone: dto?.phone ? String(dto.phone).slice(0, 30) : undefined,
      fromAt,
      toAt,
      status: 'waiting',
      notes: dto?.notes ? String(dto.notes).slice(0, 1000) : undefined,
      createdBy: user.sub,
    });
  }

  list(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    applyBranchFence(filter, user);
    if (q.status) filter.status = String(q.status);
    if (q.vehicleId) filter.vehicleId = String(q.vehicleId);
    return this.entries.find(filter).sort({ createdAt: -1 }).limit(300).lean();
  }

  async cancel(user: AuthUser, id: string) {
    const entry: any = await this.entries.findOne({ _id: id, companyId: user.companyId });
    if (!entry) throw new NotFoundException('Waitlist entry not found');
    assertResourceBranch(user, entry.branchId);
    entry.status = 'cancelled';
    await entry.save();
    return entry;
  }

  async convert(user: AuthUser, id: string, bookingId: string) {
    const entry: any = await this.entries.findOne({ _id: id, companyId: user.companyId });
    if (!entry) throw new NotFoundException('Waitlist entry not found');
    assertResourceBranch(user, entry.branchId);
    if (!bookingId) throw new BadRequestException('bookingId is required');
    entry.status = 'converted';
    entry.offeredBookingId = String(bookingId);
    entry.offeredAt = entry.offeredAt || new Date();
    await entry.save();
    return entry;
  }

  /** Offer the freed window to the first waiting customer (does not auto-create a booking). */
  async offerNext(companyId: string, vehicleId: string | undefined, fromAt: Date, toAt: Date) {
    if (!vehicleId) return null;
    const entry: any = await this.entries.findOneAndUpdate(
      {
        companyId,
        vehicleId,
        status: 'waiting',
        fromAt: { $lt: toAt },
        toAt: { $gt: fromAt },
      },
      { $set: { status: 'offered', offeredAt: new Date() } },
      { new: true, sort: { createdAt: 1 } },
    );
    if (!entry) return null;
    this.events.publish('booking.waitlist_offered', companyId, {
      waitlistId: String(entry._id),
      customerName: entry.customerName,
      vehicleId,
      fromAt,
      toAt,
      summary: `Waitlist customer ${entry.customerName} can be offered the freed vehicle`,
    });
    return entry;
  }
}
