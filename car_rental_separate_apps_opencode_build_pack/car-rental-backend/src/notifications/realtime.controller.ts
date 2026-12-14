import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { EventsService } from '../events/events.service';

const HANDOVER_TYPES = new Set([
  'KYC_SUBMITTED',
  'QR_SCANNED',
  'PICKUP_SAVED',
  'RETURN_SAVED',
  'RETURN_VERIFIED',
  'PAYMENT_COMPLETED',
  'PICKUP_QR_VERIFIED',
  'RETURN_QR_VERIFIED',
]);

/**
 * Server bridge for the handover event bus.
 *
 * The browser used to synchronise handover changes with BroadcastChannel,
 * which only reaches other tabs in the same browser. This endpoint verifies
 * that the actor is a party to the booking and republishes the event to the
 * correct principal rooms (staff, driver, customer).
 */
@Controller('realtime')
export class RealtimeController {
  constructor(
    @InjectModel(Booking.name) private readonly bookings: Model<BookingDocument>,
    private readonly events: EventsService,
  ) {}

  private async resolveCustomerId(user: AuthUser, booking: any) {
    if (user.customerId) return String(user.customerId);
    const or: any[] = [{ userId: String(user.sub) }];
    if (user.email) or.push({ email: String(user.email).toLowerCase() });
    if (user.phone) or.push({ phone: user.phone });
    const customer: any = await this.bookings.db.collection('customers').findOne(
      { companyId: booking.companyId, $or: or },
      { projection: { _id: 1 } },
    );
    return customer?._id ? String(customer._id) : null;
  }

  private async resolveDriverId(user: AuthUser, booking: any) {
    if (user.driverId) return String(user.driverId);
    const or: any[] = [{ userId: String(user.sub) }];
    if (user.email) or.push({ email: String(user.email).toLowerCase() });
    if (user.phone) or.push({ phone: user.phone });
    const driver: any = await this.bookings.db.collection('drivers').findOne(
      { companyId: booking.companyId, status: { $ne: 'deleted' }, $or: or },
      { projection: { _id: 1 } },
    );
    return driver?._id ? String(driver._id) : null;
  }

  @Post('handover')
  async handover(@CurrentUser() user: AuthUser, @Body() dto: any) {
    const bookingId = String(dto?.bookingId || '');
    const type = String(dto?.type || '').toUpperCase();
    if (!bookingId) throw new BadRequestException('bookingId is required');
    if (!HANDOVER_TYPES.has(type)) {
      throw new BadRequestException('Unknown handover event type');
    }
    const booking: any = await this.bookings
      .findOne({ _id: bookingId, companyId: user.companyId })
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');

    const role = String(user.role || '').toUpperCase();
    if (role === 'CUSTOMER' || user.isCustomer) {
      const customerId = await this.resolveCustomerId(user, booking);
      if (!customerId || String(booking.customerId) !== customerId) {
        throw new ForbiddenException('You can only publish handover events for your booking');
      }
    } else if (role === 'DRIVER' || user.isDriver) {
      const driverId = await this.resolveDriverId(user, booking);
      if (!driverId || String(booking.driverId) !== driverId) {
        throw new ForbiddenException('You can only publish handover events for your trip');
      }
    } else {
      const perms = user.permissions ?? [];
      if (!perms.includes('*') && !perms.includes('bookings.view')) {
        throw new ForbiddenException('Missing permission to publish handover events');
      }
      if (
        !user.allBranches &&
        booking.branchId &&
        !(user.branchIds ?? []).includes(String(booking.branchId))
      ) {
        throw new ForbiddenException('Handover event is outside your branch');
      }
    }

    const event = this.events.publish('booking.handover_updated', user.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      branchId: booking.branchId,
      customerId: booking.customerId,
      driverId: booking.driverId,
      vehicleId: booking.vehicleId,
      type,
      handover: dto,
      senderRole: dto?.senderRole ?? role.toLowerCase(),
      summary: `${type.replace(/_/g, ' ').toLowerCase()} on ${booking.bookingNumber}`,
    });
    return { success: true, eventId: event.id };
  }
}
