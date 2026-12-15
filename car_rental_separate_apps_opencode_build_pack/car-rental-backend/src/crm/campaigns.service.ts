import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Campaign, CampaignDocument } from './schemas/campaign.schema';
import { Customer, CustomerDocument } from './schemas/customer.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { NotificationsService } from '../notifications/notifications.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess } from '../common/utils/scope.util';

export interface DispatchCampaignDto {
  title: string;
  subject: string;
  htmlContent: string;
  discountCode: string;
  discountType?: 'percentage' | 'flat';
  discountValue: number;
  validUntil?: string;
  targetType: 'all' | 'specific' | 'destination';
  targetCriteria?: {
    destinationCities?: string[];
    vehicleCategory?: string;
    customerIds?: string[];
  };
  channel?: 'email' | 'whatsapp';
  branchId?: string;
}

@Injectable()
export class CampaignsService {
  private readonly logger = new Logger(CampaignsService.name);

  constructor(
    @InjectModel(Campaign.name) private campaignModel: Model<CampaignDocument>,
    @InjectModel(Customer.name) private customerModel: Model<CustomerDocument>,
    @InjectModel(Booking.name) private bookingModel: Model<BookingDocument>,
    private notificationsService: NotificationsService,
  ) {}

  /**
   * Preview and resolve audience based on target criteria
   */
  async previewAudience(user: AuthUser, query: { targetType: string; destination?: string; customerIds?: string[]; vehicleCategory?: string; branchId?: string }) {
    const { targetType, destination, customerIds, vehicleCategory, branchId } = query;
    const baseCustomerFilter: any = {
      companyId: user.companyId,
      status: { $ne: 'deleted' },
    };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      baseCustomerFilter.branchId = branchId;
    } else {
      applyBranchFence(baseCustomerFilter, user);
    }

    if (targetType === 'all') {
      const customers = await this.customerModel
        .find(baseCustomerFilter)
        .select('name phone email city customerNumber')
        .lean();
      return { total: customers.length, customers };
    }

    if (targetType === 'specific') {
      if (!customerIds || customerIds.length === 0) {
        return { total: 0, customers: [] };
      }
      const customers = await this.customerModel
        .find({ ...baseCustomerFilter, _id: { $in: customerIds } })
        .select('name phone email city customerNumber')
        .lean();
      return { total: customers.length, customers };
    }

    if (targetType === 'destination') {
      const bookingFilter: any = { companyId: user.companyId };
      if (branchId && branchId !== 'all') {
        assertBranchAccess(user, branchId);
        bookingFilter.branchId = branchId;
      } else {
        applyBranchFence(bookingFilter, user);
      }
      if (destination && destination.trim()) {
        const regex = new RegExp(destination.trim(), 'i');
        bookingFilter.$or = [
          { 'trip.drop': regex },
          { 'trip.dropoff': regex },
          { 'trip.pickup': regex },
          { 'trip.destination': regex },
          { 'trip.dropoffLocation': regex },
          { 'trip.pickupLocation': regex },
          { 'trip.city': regex },
        ];
      }
      if (vehicleCategory) {
        bookingFilter['vehicleCategory'] = vehicleCategory;
      }

      const bookings = await this.bookingModel.find(bookingFilter).select('customerId').lean();
      const customerIdsFromBookings = Array.from(
        new Set(bookings.map((b: any) => String(b.customerId)).filter(Boolean)),
      );

      if (customerIdsFromBookings.length === 0) {
        return { total: 0, customers: [] };
      }

      const customers = await this.customerModel
        .find({ ...baseCustomerFilter, _id: { $in: customerIdsFromBookings } })
        .select('name phone email city customerNumber')
        .lean();

      return { total: customers.length, customers };
    }

    return { total: 0, customers: [] };
  }

  /**
   * Dispatch Promotional Campaign to selected audience
   */
  async dispatchCampaign(user: AuthUser, dto: DispatchCampaignDto) {
    if (!dto.title || !dto.subject || !dto.htmlContent || !dto.discountCode) {
      throw new BadRequestException('Title, subject, HTML content, and discount code are required.');
    }
    if (dto.branchId) assertBranchAccess(user, dto.branchId);
    const campaignBranchId =
      dto.branchId && dto.branchId !== 'all'
        ? dto.branchId
        : !user.allBranches
          ? user.branchIds?.[0]
          : undefined;

    // Resolve audience
    const audience = await this.previewAudience(user, {
      targetType: dto.targetType,
      destination: dto.targetCriteria?.destinationCities?.[0],
      customerIds: dto.targetCriteria?.customerIds,
      vehicleCategory: dto.targetCriteria?.vehicleCategory,
      branchId: campaignBranchId,
    });

    if (audience.customers.length === 0) {
      throw new BadRequestException('No customers matched the selected audience criteria.');
    }

    const channel = dto.channel || 'email';

    // If channel is WhatsApp, hold as requested
    if (channel === 'whatsapp') {
      const campaign = await this.campaignModel.create({
        companyId: user.companyId,
        branchId: campaignBranchId,
        title: dto.title,
        subject: dto.subject,
        htmlContent: dto.htmlContent,
        discountCode: dto.discountCode,
        discountType: dto.discountType || 'percentage',
        discountValue: dto.discountValue,
        validUntil: dto.validUntil ? new Date(dto.validUntil) : undefined,
        targetType: dto.targetType,
        targetCriteria: dto.targetCriteria,
        recipientCount: audience.customers.length,
        recipients: audience.customers.map((c: any) => ({
          customerId: String(c._id),
          name: c.name,
          email: c.email || '',
          phone: c.phone || '',
          status: 'ON_HOLD',
        })),
        channel: 'whatsapp',
        status: 'on_hold',
        createdBy: user.email,
        sentAt: new Date(),
      });

      return {
        success: true,
        campaignId: campaign._id,
        recipientCount: audience.customers.length,
        status: 'on_hold',
        message: 'Campaign created! WhatsApp delivery is currently held on pending status as requested.',
      };
    }

    // Email dispatch workflow
    const formattedExpiry = dto.validUntil ? new Date(dto.validUntil).toLocaleDateString('en-IN') : 'Limited Time';
    const discountFormatted = dto.discountType === 'flat' ? `₹${dto.discountValue}` : `${dto.discountValue}%`;

    const recipientsLog: any[] = [];

    for (const cust of audience.customers) {
      if (!cust.email) continue;

      // Dynamic variable substitution
      const personalizedHtml = dto.htmlContent
        .replace(/{{customer_name}}/gi, cust.name || 'Valued Customer')
        .replace(/{{discount_code}}/gi, dto.discountCode)
        .replace(/{{discount_value}}/gi, discountFormatted)
        .replace(/{{valid_until}}/gi, formattedExpiry)
        .replace(/{{booking_link}}/gi, 'https://rental.domain/booking');
      const plainText =
        personalizedHtml
          .replace(/<[^>]*>/g, ' ')
          .replace(/&nbsp;/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 1900) || dto.subject;

      // Dispatch via NotificationsService (trusted fan-out bypasses manual throttle).
      try {
        const delivered = await this.notificationsService.notify(user.companyId, {
          event: 'marketing.promotional_offer',
          channel: 'email',
          to: cust.email,
          customerId: String(cust._id),
          title: dto.subject.replace(/{{customer_name}}/gi, cust.name || 'Valued Customer'),
          body: plainText,
          htmlBody: personalizedHtml,
          internal: true,
          data: {
            recipientEmail: cust.email,
            discountCode: dto.discountCode,
            discountValue: dto.discountValue,
          },
        });
        recipientsLog.push({
          customerId: String(cust._id),
          name: cust.name,
          email: cust.email,
          phone: cust.phone,
          status: delivered ? 'DELIVERED' : 'SUPPRESSED',
        });
      } catch (err: any) {
        this.logger.warn(`Failed to dispatch promo email to ${cust.email}: ${err.message}`);
        recipientsLog.push({
          customerId: String(cust._id),
          name: cust.name,
          email: cust.email,
          phone: cust.phone,
          status: 'FAILED',
        });
      }
    }

    const campaign = await this.campaignModel.create({
      companyId: user.companyId,
      branchId: campaignBranchId,
      title: dto.title,
      subject: dto.subject,
      htmlContent: dto.htmlContent,
      discountCode: dto.discountCode,
      discountType: dto.discountType || 'percentage',
      discountValue: dto.discountValue,
      validUntil: dto.validUntil ? new Date(dto.validUntil) : undefined,
      targetType: dto.targetType,
      targetCriteria: dto.targetCriteria,
      recipientCount: recipientsLog.length,
      recipients: recipientsLog,
      channel: 'email',
      status: 'sent',
      createdBy: user.email,
      sentAt: new Date(),
    });

    return {
      success: true,
      campaignId: campaign._id,
      recipientCount: recipientsLog.length,
      status: 'sent',
      message: `Campaign "${dto.title}" successfully dispatched to ${recipientsLog.length} customers!`,
    };
  }

  /**
   * List campaign history for the company
   */
  async listCampaigns(user: AuthUser, branchId?: string) {
    const filter: any = { companyId: user.companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      filter.branchId = branchId;
    } else {
      applyBranchFence(filter, user);
    }
    return this.campaignModel.find(filter).sort({ createdAt: -1 }).limit(50).lean();
  }
}
