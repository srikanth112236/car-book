import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';
import { MarketplaceListing, MarketplaceListingDocument } from '../schemas/marketplace-listing.schema';
import { MarketplaceDisputeCase, MarketplaceDisputeCaseDocument } from '../schemas/marketplace-dispute-case.schema';
import { Booking, BookingDocument } from '../../bookings/schemas/booking.schema';
import { Customer, CustomerDocument } from '../../crm/schemas/customer.schema';
import { CustomerReview, CustomerReviewDocument } from '../../portal/schemas/customer-review.schema';
import { MarketplaceLedgerService } from '../settlements/marketplace-ledger.service';
import { invalidateMarketplaceSearchCache } from '../catalog/marketplace-search-cache';
import { EventsService } from '../../events/events.service';
import {
  DecideMarketplaceDisputeDto,
  RaiseMarketplaceDisputeDto,
  RespondMarketplaceDisputeDto,
} from '../dto/marketplace-trust.dto';

const DISPUTE_TERMINAL = ['resolved', 'closed'];
const DISPUTE_TRANSITIONS: Record<string, string[]> = {
  open: ['evidence', 'response', 'resolved', 'closed'],
  evidence: ['response', 'resolved', 'closed'],
  response: ['resolved', 'appealed', 'closed'],
  appealed: ['resolved', 'closed'],
  resolved: ['appealed', 'closed'],
  closed: [],
};

/**
 * Marketplace trust (Wave F): verified reviews, dispute cases with a shared
 * timeline, and a rule-based risk view. Nothing here claims ML fraud scoring.
 */
@Injectable()
export class MarketplaceTrustService {
  constructor(
    @InjectModel(MarketplaceSeller.name) private sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(MarketplaceListing.name) private listings: Model<MarketplaceListingDocument>,
    @InjectModel(MarketplaceDisputeCase.name) private disputes: Model<MarketplaceDisputeCaseDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(CustomerReview.name) private reviews: Model<CustomerReviewDocument>,
    private readonly ledger: MarketplaceLedgerService,
    private readonly events: EventsService,
    private readonly audit: AuditLogService,
  ) {}

  private isPlatform(user: AuthUser): boolean {
    return Boolean(user.isPlatformSuperAdmin) || String(user.companyId) === 'platform_global';
  }

  private isVendorRole(user: AuthUser): boolean {
    return user.role === 'VENDOR_ADMIN' || user.role === 'VENDOR_STAFF';
  }

  private async mySeller(user: AuthUser): Promise<any> {
    const rows: any[] = await this.sellers.find({ vendorUserIds: user.sub }).lean();
    if (rows.length) return rows[0];
    return this.sellers.findOne({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] }).lean();
  }

  /** Booking + contact verification shared by reviews and disputes. */
  private async verifiedBooking(bookingNumber: string, phone: string, statuses: string[]) {
    const booking: any = await this.bookings.findOne({ bookingNumber: String(bookingNumber).trim(), marketplace: true }).lean();
    if (!booking) throw new NotFoundException('Booking not found for those details');
    const customer: any = booking.customerId
      ? await this.customers.findOne({ _id: booking.customerId, companyId: booking.companyId }).lean()
      : null;
    const digits = String(phone || '').replace(/\D/g, '');
    const matches = customer?.phone && digits && String(customer.phone).replace(/\D/g, '').slice(-10) === digits.slice(-10);
    if (!matches) throw new NotFoundException('Booking not found for those details');
    if (statuses.length && !statuses.includes(String(booking.status))) {
      throw new BadRequestException(`This action needs a booking in: ${statuses.join(', ')}`);
    }
    return { booking, customer };
  }

  // ---- reviews (F1) --------------------------------------------------------

  async submitPublicReview(input: { bookingNumber: string; phone: string; rating: number; comment?: string }) {
    const { booking, customer } = await this.verifiedBooking(input.bookingNumber, input.phone, ['Completed']);
    const existing: any = await this.reviews.findOne({ companyId: booking.companyId, customerId: String(customer._id), bookingId: String(booking._id) }).lean();
    if (existing) throw new BadRequestException('This booking has already been reviewed');
    const review = await this.reviews.create({
      companyId: booking.companyId,
      customerId: String(customer._id),
      bookingId: String(booking._id),
      sellerId: booking.sellerId,
      marketplaceListingId: booking.marketplaceListingId,
      marketplace: true,
      rating: input.rating,
      comment: input.comment ? String(input.comment).slice(0, 2000) : undefined,
      status: 'pending',
    });
    await this.audit.write({
      companyId: booking.companyId,
      actorId: 'public',
      action: 'marketplace.review.submit',
      entity: 'customer-review',
      entityId: String((review as any)._id),
      after: { sellerId: booking.sellerId, rating: input.rating },
    });
    return { success: true, status: 'pending', message: 'Thanks - your review is awaiting moderation.' };
  }

  async listReviews(user: AuthUser, status?: string) {
    const filter: Record<string, any> = { marketplace: true };
    if (status) filter.status = status;
    if (!this.isPlatform(user)) {
      if (this.isVendorRole(user)) {
        const seller: any = await this.mySeller(user);
        if (!seller) return [];
        filter.sellerId = seller.sellerId;
      } else {
        filter.companyId = user.companyId;
      }
    }
    return this.reviews.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }

  async vendorReply(user: AuthUser, reviewId: string, reply: string) {
    const seller: any = await this.mySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    const review: any = await this.reviews.findOne({ _id: reviewId, sellerId: seller.sellerId });
    if (!review) throw new NotFoundException('Review not found');
    review.sellerReply = String(reply).slice(0, 1000);
    review.sellerRepliedAt = new Date();
    await review.save();
    return review;
  }

  async moderateReview(actor: AuthUser, reviewId: string, decision: 'publish' | 'reject', reason?: string) {
    const review: any = await this.reviews.findById(reviewId);
    if (!review?.marketplace) throw new NotFoundException('Review not found');
    if (review.status !== 'pending') throw new BadRequestException(`Review is already '${review.status}'`);
    review.status = decision === 'publish' ? 'published' : 'rejected';
    review.staffResponse = reason ? String(reason).slice(0, 500) : review.staffResponse;
    await review.save();
    if (review.sellerId) await this.recomputeSellerRating(String(review.sellerId));
    await this.audit.write({
      companyId: actor.companyId,
      actorId: actor.sub,
      action: `marketplace.review.${decision}`,
      entity: 'customer-review',
      entityId: String(review._id),
    });
    return { success: true, status: review.status };
  }

  /** Seller rating = average of published marketplace reviews (one decimal). */
  async recomputeSellerRating(sellerId: string) {
    const agg: any[] = await this.reviews.aggregate([
      { $match: { sellerId, marketplace: true, status: 'published' } },
      { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
    ]);
    const avg = Number(agg[0]?.avg ?? 0);
    const rating = Math.round(avg * 10) / 10;
    await this.sellers.updateOne({ sellerId }, { $set: { rating } });
    invalidateMarketplaceSearchCache('seller.rating');
    return { rating, count: agg[0]?.count ?? 0 };
  }

  // ---- disputes (F2) -------------------------------------------------------

  async raisePublicDispute(input: RaiseMarketplaceDisputeDto) {
    const { booking, customer } = await this.verifiedBooking(input.bookingNumber, input.phone, [
      'Confirmed', 'Ride Started', 'Ride In Progress', 'Completed',
    ]);
    const now = new Date();
    const open = await this.disputes.countDocuments({
      bookingId: String(booking._id),
      raisedById: String(customer._id),
      status: { $nin: DISPUTE_TERMINAL },
    });
    if (open > 0) throw new BadRequestException('An open case already exists for this booking');
    const dispute = await this.disputes.create({
      caseId: `DC-${Date.now().toString(36).toUpperCase()}`,
      ownerCompanyId: booking.companyId,
      sellerId: booking.sellerId,
      bookingId: String(booking._id),
      customerId: String(customer._id),
      raisedBy: 'customer',
      raisedById: String(customer._id),
      type: input.type,
      status: 'open',
      claimedAmount: input.claimedAmount ?? 0,
      description: String(input.description).slice(0, 2000),
      slaDueAt: new Date(now.getTime() + 3 * 86_400_000),
      timeline: [{ at: now, by: 'customer', action: 'opened', note: String(input.description).slice(0, 500) }],
    });
    try {
      this.events.publish('marketplace.dispute.opened', String(booking.companyId), {
        sellerId: booking.sellerId,
        caseId: (dispute as any).caseId,
        bookingId: String(booking._id),
        branchId: booking.branchId,
      });
    } catch {
      /* realtime is best-effort */
    }
    return { success: true, caseId: (dispute as any).caseId, status: 'open', slaDueAt: (dispute as any).slaDueAt };
  }

  async listDisputes(user: AuthUser, status?: string) {
    const filter: Record<string, any> = {};
    if (status) filter.status = status;
    if (!this.isPlatform(user)) {
      if (this.isVendorRole(user)) {
        const seller: any = await this.mySeller(user);
        if (!seller) return [];
        filter.sellerId = seller.sellerId;
      } else {
        filter.ownerCompanyId = user.companyId;
      }
    }
    return this.disputes.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }

  async getDispute(user: AuthUser, id: string) {
    const filter: Record<string, any> = { _id: id };
    if (!this.isPlatform(user)) {
      if (this.isVendorRole(user)) {
        const seller: any = await this.mySeller(user);
        filter.sellerId = seller?.sellerId;
      } else {
        filter.ownerCompanyId = user.companyId;
      }
    }
    const dispute = await this.disputes.findOne(filter).lean();
    if (!dispute) throw new NotFoundException('Case not found');
    return dispute;
  }

  async vendorRespond(user: AuthUser, id: string, dto: RespondMarketplaceDisputeDto) {
    const seller: any = await this.mySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    const dispute: any = await this.disputes.findOne({ _id: id, sellerId: seller.sellerId });
    if (!dispute) throw new NotFoundException('Case not found');
    if (DISPUTE_TERMINAL.includes(String(dispute.status))) throw new BadRequestException('Case is already closed');
    dispute.timeline = [
      ...(dispute.timeline ?? []),
      { at: new Date(), by: `seller:${user.sub}`, action: dto.accept ? 'accepted' : 'responded', note: String(dto.message).slice(0, 2000), evidence: dto.evidence ?? [] },
    ];
    dispute.status = dto.accept ? 'resolved' : 'response';
    if (dto.accept) {
      dispute.resolution = 'Accepted by seller';
      dispute.resolvedAt = new Date();
      dispute.resolvedBy = user.sub;
    }
    await dispute.save();
    return dispute;
  }

  async decideDispute(actor: AuthUser, id: string, dto: DecideMarketplaceDisputeDto) {
    const dispute: any = await this.disputes.findById(id);
    if (!dispute) throw new NotFoundException('Case not found');
    if (!this.isPlatform(actor) && String(dispute.ownerCompanyId) !== String(actor.companyId)) {
      throw new NotFoundException('Case not found');
    }
    if (DISPUTE_TERMINAL.includes(String(dispute.status))) throw new BadRequestException('Case is already closed');
    if (!(DISPUTE_TRANSITIONS[dispute.status] ?? []).includes('resolved')) {
      throw new BadRequestException(`Case cannot be resolved from '${dispute.status}'`);
    }
    const deduction = dto.decision === 'reject' ? 0 : Math.max(0, Number(dto.deductionAmount) || 0);
    const refund = dto.decision === 'reject' ? 0 : Math.max(0, Number(dto.refundAmount) || 0);
    if (dto.decision !== 'reject' && deduction === 0 && refund === 0) {
      throw new BadRequestException('A deduction or refund amount is required');
    }
    dispute.status = 'resolved';
    dispute.deductionAmount = deduction;
    dispute.refundAmount = refund;
    dispute.resolution = String(dto.resolution).slice(0, 1000);
    dispute.resolvedBy = actor.sub;
    dispute.resolvedAt = new Date();
    dispute.timeline = [
      ...(dispute.timeline ?? []),
      { at: new Date(), by: `support:${actor.sub}`, action: 'resolved', note: dispute.resolution, deduction, refund },
    ];
    await dispute.save();

    // Money side: seller damage compensation is a credit, a customer refund is a
    // clawback (debit). Everything lands in the append-only ledger.
    if (deduction > 0) {
      await this.ledger.postAdjustment({
        sellerId: dispute.sellerId,
        bookingId: dispute.bookingId,
        type: 'adjustment',
        direction: 'credit',
        amount: deduction,
        meta: { caseId: dispute.caseId, reason: 'damage-deduction' },
        actorId: actor.sub,
      });
    }
    if (refund > 0) {
      await this.ledger.postAdjustment({
        sellerId: dispute.sellerId,
        bookingId: dispute.bookingId,
        type: 'refund',
        direction: 'debit',
        amount: refund,
        meta: { caseId: dispute.caseId, reason: 'customer-refund' },
        actorId: actor.sub,
      });
    }
    await this.audit.write({
      companyId: actor.companyId,
      actorId: actor.sub,
      action: 'marketplace.dispute.resolve',
      entity: 'marketplace.dispute',
      entityId: String(dispute._id),
      after: { caseId: dispute.caseId, decision: dto.decision, deduction, refund },
    });
    try {
      this.events.publish('marketplace.dispute.resolved', String(dispute.ownerCompanyId), {
        sellerId: dispute.sellerId,
        caseId: dispute.caseId,
        bookingId: dispute.bookingId,
        deduction,
        refund,
      });
    } catch {
      /* realtime is best-effort */
    }
    return dispute;
  }

  // ---- risk (F4) -----------------------------------------------------------

  /** Rule-based risk view. No ML scoring is claimed. */
  async riskOverview(user: AuthUser) {
    const match: Record<string, any> = this.isPlatform(user) ? {} : { ownerCompanyId: user.companyId };
    const [duplicateRegistrations, sellersWithOpenDisputes] = await Promise.all([
      this.listings.aggregate([
        { $match: { ...match, 'vehicleSnapshot.registrationNumber': { $exists: true, $nin: [null, ''] } } },
        {
          $group: {
            _id: '$vehicleSnapshot.registrationNumber',
            count: { $sum: 1 },
            sellers: { $addToSet: '$sellerId' },
            listingIds: { $push: '$listingId' },
          },
        },
        { $match: { count: { $gt: 1 } } },
        { $limit: 50 },
      ]),
      this.disputes.aggregate([
        { $match: { ...match, status: { $nin: DISPUTE_TERMINAL } } },
        { $group: { _id: '$sellerId', openCases: { $sum: 1 }, claimed: { $sum: '$claimedAmount' } } },
        { $sort: { openCases: -1 } },
        { $limit: 50 },
      ]),
    ]);
    return {
      generatedAt: new Date().toISOString(),
      duplicateRegistrations,
      sellersWithOpenDisputes,
      rules: [
        'Settlements are held while a seller has unresolved disputes',
        'Duplicate registration numbers across sellers are flagged for review',
        'Only verified-booking reviews can be published',
      ],
    };
  }
}
