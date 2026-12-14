import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { ACTIVE_BOOKING_STATUSES } from '../bookings/booking-state.service';
import { applyBranchFence } from '../common/utils/scope.util';

const HOUR = 3_600_000;

function hoursUntil(value: any) {
  const at = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(at) ? (at - Date.now()) / HOUR : Number.POSITIVE_INFINITY;
}

function money(value: any) {
  return Math.round(Number(value || 0) * 100) / 100;
}

@Injectable()
export class OpsCommandService {
  constructor(
    @InjectModel(Booking.name) private readonly bookings: Model<BookingDocument>,
    @InjectModel(Vehicle.name) private readonly vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private readonly drivers: Model<DriverDocument>,
    @InjectModel(Payment.name) private readonly payments: Model<PaymentDocument>,
    @InjectModel(Lead.name) private readonly leads: Model<LeadDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
  ) {}

  private expiryItems(rows: any[], fields: string[], kind: 'driver' | 'vehicle') {
    const items: any[] = [];
    const now = Date.now();
    const add = (row: any, label: string, value: any) => {
      if (!value) return;
      const at = new Date(value).getTime();
      if (!Number.isFinite(at)) return;
      const daysLeft = Math.ceil((at - now) / 86_400_000);
      if (daysLeft > 30) return;
      items.push({
        id: String(row._id),
        kind,
        name: row.name || row.registrationNumber || String(row._id),
        document: label,
        expiry: new Date(at).toISOString(),
        daysLeft,
        reason: daysLeft < 0 ? `${label} expired` : `${label} expires in ${daysLeft} day(s)`,
        action: {
          label: 'Open compliance',
          to: kind === 'driver' ? '/admin/drivers' : '/admin/compliance',
        },
      });
    };
    for (const row of rows) {
      for (const field of fields) add(row, field, row?.[field]);
      for (const doc of Array.isArray(row?.documents) ? row.documents : []) {
        add(row, doc.type || doc.name || doc.docType || 'document', doc.expiry || doc.expiresAt || doc.validTo);
      }
      const compliance = row?.compliance;
      if (compliance && typeof compliance === 'object') {
        for (const [key, value] of Object.entries(compliance)) {
          if (!value || typeof value !== 'object') continue;
          const expiry = (value as any).expiry || (value as any).expiresAt || (value as any).validTo;
          add(row, key, expiry);
        }
      }
    }
    return items.sort((a, b) => a.daysLeft - b.daysLeft);
  }

  async commandCenter(user: AuthUser) {
    const filter: any = { companyId: user.companyId, status: { $in: ACTIVE_BOOKING_STATUSES } };
    applyBranchFence(filter, user);
    const since = new Date(Date.now() - 24 * HOUR);

    const bookings = await this.bookings
      .find(filter)
      .select('bookingNumber status scheduledAt estimatedHours vehicleId driverId withDriver customerId paymentSummary pricingSnapshot branchId')
      .sort({ scheduledAt: 1 })
      .limit(500)
      .lean();
    const customerIds = [...new Set((bookings as any[]).map((b) => b.customerId).filter(Boolean))];

    const [vehicles, drivers, customerRows, newLeads, newBookings, completed, cancelled, paymentRows] =
      await Promise.all([
        this.vehicles
          .find({ companyId: user.companyId })
          .select('registrationNumber status licenseExpiry insuranceExpiry fitnessExpiry permitExpiry documents compliance')
          .limit(500)
          .lean(),
        this.drivers
          .find({ companyId: user.companyId, status: { $ne: 'deleted' } })
          .select('name status licenseExpiry badgeExpiry medicalExpiry policeVerificationExpiry')
          .limit(500)
          .lean(),
        customerIds.length
          ? this.customers
              .find({ companyId: user.companyId, _id: { $in: customerIds } })
              .select('name phone')
              .lean()
          : Promise.resolve([]),
        this.leads.countDocuments({ companyId: user.companyId, createdAt: { $gte: since } }),
        this.bookings.countDocuments({ companyId: user.companyId, createdAt: { $gte: since } }),
        this.bookings.countDocuments({ companyId: user.companyId, status: 'Completed', completedAt: { $gte: since } }),
        this.bookings.countDocuments({ companyId: user.companyId, status: 'Cancelled', 'cancellation.cancelledAt': { $gte: since } }),
        this.payments.aggregate([
          {
            $match: {
              companyId: user.companyId,
              status: 'Paid',
              paidAt: { $gte: since },
            },
          },
          { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
        ]),
      ]);

    const customerMap = new Map((customerRows as any[]).map((c) => [String(c._id), c]));
    const now = Date.now();

    const base = (booking: any) => {
      const customer: any = customerMap.get(String(booking.customerId));
      return {
        bookingId: String(booking._id),
        bookingNumber: booking.bookingNumber,
        status: booking.status,
        branchId: booking.branchId,
        scheduledAt: booking.scheduledAt,
        customer: customer ? { name: customer.name, phone: customer.phone } : null,
        vehicleId: booking.vehicleId,
        driverId: booking.driverId,
      };
    };

    const unassigned = (bookings as any[])
      .filter((b) => !b.vehicleId || (b.withDriver !== false && !b.driverId))
      .slice(0, 50)
      .map((b) => ({
        ...base(b),
        reason: !b.vehicleId
          ? 'No vehicle assigned'
          : b.withDriver !== false
            ? 'No driver assigned'
            : 'Vehicle missing',
        priority: hoursUntil(b.scheduledAt) <= 2 ? 'critical' : hoursUntil(b.scheduledAt) <= 6 ? 'high' : 'normal',
        action: { label: 'Assign now', to: `/admin/dispatch?bookingId=${String(b._id)}` },
        secondary: { label: 'Preview impact', kind: 'impact', bookingId: String(b._id) },
      }));

    const atRisk = (bookings as any[])
      .filter((b) => {
        const until = hoursUntil(b.scheduledAt);
        const balance = Number(b.paymentSummary?.balance || 0);
        const assigned = Boolean(b.vehicleId) && (b.withDriver === false || Boolean(b.driverId));
        return (
          (until <= 4 && until >= -2 && (!assigned || balance > 0)) ||
          (String(b.status) === 'Confirmed' && !assigned)
        );
      })
      .slice(0, 50)
      .map((b) => {
        const balance = money(b.paymentSummary?.balance);
        const reasons = [];
        if (!b.vehicleId) reasons.push('vehicle missing');
        if (b.withDriver !== false && !b.driverId) reasons.push('driver missing');
        if (balance > 0) reasons.push(`₹${balance} balance`);
        if (hoursUntil(b.scheduledAt) <= 2) reasons.push('pickup within 2h');
        return {
          ...base(b),
          reason: reasons.join(' · ') || 'Needs attention',
          priority: hoursUntil(b.scheduledAt) <= 2 ? 'critical' : 'high',
          action: { label: 'Fix dispatch', to: `/admin/dispatch?bookingId=${String(b._id)}` },
          secondary: { label: 'Preview impact', kind: 'impact', bookingId: String(b._id) },
        };
      });

    const overdueReturns = (bookings as any[])
      .filter((b) => {
        if (!['Ride Started', 'Ride In Progress'].includes(String(b.status))) return false;
        const start = b.scheduledAt ? new Date(b.scheduledAt).getTime() : NaN;
        if (!Number.isFinite(start)) return false;
        return start + Math.max(1, Number(b.estimatedHours || 4)) * HOUR < now;
      })
      .slice(0, 50)
      .map((b) => {
        const start = new Date(b.scheduledAt).getTime();
        const due = start + Math.max(1, Number(b.estimatedHours || 4)) * HOUR;
        return {
          ...base(b),
          reason: `Overdue by ${Math.max(1, Math.round((now - due) / HOUR))}h`,
          priority: 'critical',
          action: { label: 'Start return', to: `/admin/handover?bookingId=${String(b._id)}` },
        };
      });

    const paymentPending = (bookings as any[])
      .filter((b) => Number(b.paymentSummary?.balance || 0) > 0)
      .sort((a, b) => Number(b.paymentSummary?.balance || 0) - Number(a.paymentSummary?.balance || 0))
      .slice(0, 50)
      .map((b) => ({
        ...base(b),
        reason: `₹${money(b.paymentSummary.balance)} outstanding`,
        priority: hoursUntil(b.scheduledAt) <= 2 ? 'high' : 'normal',
        action: { label: 'Collect payment', to: `/admin/bookings/${String(b._id)}` },
      }));

    const documentExpiring = [
      ...this.expiryItems(drivers as any[], ['licenseExpiry', 'badgeExpiry', 'medicalExpiry', 'policeVerificationExpiry'], 'driver'),
      ...this.expiryItems(vehicles as any[], ['licenseExpiry', 'insuranceExpiry', 'fitnessExpiry', 'permitExpiry'], 'vehicle'),
    ].slice(0, 50);

    const paymentTotal = Number((paymentRows as any[])[0]?.total || 0);
    const paymentCount = Number((paymentRows as any[])[0]?.count || 0);

    return {
      generatedAt: new Date().toISOString(),
      counts: {
        unassigned: unassigned.length,
        atRisk: atRisk.length,
        overdueReturns: overdueReturns.length,
        paymentPending: paymentPending.length,
        documentsExpiring: documentExpiring.length,
      },
      sections: {
        unassigned,
        atRisk,
        overdueReturns,
        paymentPending,
        documentsExpiring: documentExpiring,
      },
      digest: {
        newLeads,
        newBookings,
        completedBookings: completed,
        cancelledBookings: cancelled,
        paymentsReceived: paymentCount,
        revenueReceived: money(paymentTotal),
      },
    };
  }
}
