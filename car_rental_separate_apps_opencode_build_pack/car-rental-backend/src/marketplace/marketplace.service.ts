import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { normalizeRole } from '../common/auth/roles';
import { AuditLogService } from '../common/audit/audit-log.service';
import { MarketplaceSeller, MarketplaceSellerDocument } from './schemas/marketplace-seller.schema';
import { MarketplaceListing, MarketplaceListingDocument } from './schemas/marketplace-listing.schema';
import { MarketplaceLedgerService } from './settlements/marketplace-ledger.service';
import { normalizeCancellationPolicy } from './bookings/cancellation-policy';
import { invalidateMarketplaceSearchCache } from './catalog/marketplace-search-cache';
import { EsignGateway } from '../contracts/esign.provider';
import { EventsService } from '../events/events.service';
import { createHash } from 'crypto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { SuperadminService } from '../superadmin/superadmin.service';
import { UsersService } from '../users/users.service';
import { RolesService } from '../roles/roles.service';
import {
  CreateSubVendorDto,
  PayoutMethodDto,
  RegisterSellerDto,
  ReviewKycDto,
  SubmitKycDto,
  TenantMarketplaceSettingsDto,
  UpdateSubVendorDto,
} from './dto/marketplace.dto';

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,60}$/;

type SellerQuery = { status?: string; type?: string; search?: string; page?: number; limit?: number };

/** Allowed seller status transitions. Anything else is rejected server-side. */
const SELLER_TRANSITIONS: Record<string, string[]> = {
  draft: ['pending_kyc', 'under_review', 'rejected'],
  pending_kyc: ['under_review', 'rejected'],
  under_review: ['approved', 'rejected'],
  approved: ['suspended'],
  suspended: ['approved', 'rejected'],
  rejected: ['pending_kyc', 'under_review'],
};

/**
 * Marketplace lifecycle (Waves A-B).
 *
 * Scope rules:
 * - Platform operators (SUPERADMIN and platform workspace) see every seller.
 * - Vendor workspaces (VENDOR_ADMIN / VENDOR_STAFF) see only sellers bound to
 *   them through vendorUserIds - never a sibling sub-vendor.
 * - Tenants see the sellers they own or parent.
 */
@Injectable()
export class MarketplaceService {
  constructor(
    @InjectModel(MarketplaceSeller.name) private sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(MarketplaceListing.name) private listings: Model<MarketplaceListingDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    private readonly superadmin: SuperadminService,
    private readonly usersService: UsersService,
    private readonly rolesService: RolesService,
    private readonly ledger: MarketplaceLedgerService,
    private readonly esign: EsignGateway,
    private readonly events: EventsService,
    private readonly audit: AuditLogService,
  ) {}

  private isPlatform(user: AuthUser): boolean {
    return Boolean(user.isPlatformSuperAdmin) || String(user.companyId) === 'platform_global';
  }

  private isVendorRole(user: AuthUser): boolean {
    const role = normalizeRole(user.role, user.isPlatformSuperAdmin);
    if (role === 'VENDOR_ADMIN' || role === 'VENDOR_STAFF') return true;
    // A seller-owner workspace admin is also a vendor when a seller is bound to them.
    return false;
  }

  /** Company/seller scope for reads, independent of role label. */
  private async scopeFilter(user: AuthUser): Promise<Record<string, any>> {
    if (this.isPlatform(user)) return {};
    if (this.isVendorRole(user)) return { vendorUserIds: user.sub };
    return { $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] };
  }

  private assertCanRead(user: AuthUser, seller: any): void {
    if (!seller) throw new NotFoundException('Seller not found');
    if (this.isPlatform(user)) return;
    const company = String(user.companyId);
    if (String(seller.ownerCompanyId) === company || String(seller.tenantId) === company) return;
    if ((seller.vendorUserIds ?? []).map(String).includes(String(user.sub))) return;
    throw new NotFoundException('Seller not found');
  }

  private assertSellerTransition(from: string, to: string): void {
    if (from === to) return;
    const allowed = SELLER_TRANSITIONS[from] ?? [];
    if (!allowed.includes(to)) {
      throw new BadRequestException(`Seller cannot move from '${from}' to '${to}'`);
    }
  }

  private async auditSeller(actor: AuthUser, action: string, seller: any, after: Record<string, any> = {}) {
    await this.audit.write({
      companyId: actor.companyId,
      actorId: actor.sub,
      action,
      entity: 'marketplace.seller',
      entityId: String(seller._id),
      after: { sellerId: seller.sellerId, status: seller.status, ...after },
    });
  }

  private async setStatus(actor: AuthUser, seller: any, next: string, reason?: string, action = 'marketplace.seller.status') {
    this.assertSellerTransition(String(seller.status), next);
    const before = seller.status;
    seller.status = next;
    seller.statusReason = reason ? String(reason).slice(0, 500) : undefined;
    seller.statusChangedAt = new Date();
    if (next === 'approved' && !seller.kycVerifiedAt) seller.kycVerifiedAt = new Date();
    await seller.save();
    invalidateMarketplaceSearchCache('seller.status');
    await this.auditSeller(actor, action, seller, { before, reason: reason || undefined });
    if (next === 'approved' || next === 'rejected') {
      try {
        this.events.publish(
          next === 'approved' ? 'marketplace.seller.approved' : 'marketplace.seller.rejected',
          String(seller.ownerCompanyId),
          { sellerId: seller.sellerId, status: next, reason: reason || undefined },
        );
      } catch {
        /* realtime is best-effort */
      }
    }
    return seller;
  }

  // ---- reads ---------------------------------------------------------------

  async listSellers(user: AuthUser, query: SellerQuery) {
    const filter: Record<string, any> = { ...(await this.scopeFilter(user)) };
    if (query.status) filter.status = query.status;
    if (query.type) filter.type = query.type;
    if (query.search) filter.displayName = { $regex: String(query.search).slice(0, 80), $options: 'i' };
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 25));
    const [rows, total] = await Promise.all([
      this.sellers.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.sellers.countDocuments(filter),
    ]);
    return { rows, total, page, limit };
  }

  async getSeller(user: AuthUser, id: string) {
    const seller = await this.sellers.findById(id).lean();
    this.assertCanRead(user, seller);
    return seller;
  }

  async getSeller360(user: AuthUser, id: string) {
    const seller: any = await this.getSeller(user, id);
    const [listings, byStatus] = await Promise.all([
      this.listings.find({ sellerId: seller.sellerId }).sort({ createdAt: -1 }).limit(20).lean(),
      this.listings.aggregate([
        { $match: { sellerId: seller.sellerId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);
    return {
      seller,
      listings,
      listingCounts: Object.fromEntries(byStatus.map((row: any) => [row._id, row.count])),
    };
  }

  /** The seller attached to the signed-in workspace, if any. */
  async getMySeller(user: AuthUser) {
    if (this.isPlatform(user)) return null;
    if (this.isVendorRole(user)) {
      return this.sellers.findOne({ vendorUserIds: user.sub }).sort({ createdAt: 1 }).lean();
    }
    return this.sellers
      .findOne({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] })
      .sort({ createdAt: 1 })
      .lean();
  }

  /** Supply health for the seller dashboard (Wave C6). */
  async overview(user: AuthUser) {
    const seller: any = await this.getMySeller(user);
    if (!seller) {
      return {
        seller: null,
        marketplaceEnabled: false,
        listingCounts: {},
        totalListings: 0,
        instantBookListings: 0,
        oneWayListings: 0,
        expiringDocuments: 0,
        expiredDocuments: 0,
      };
    }
    const [byStatus, rows] = await Promise.all([
      this.listings.aggregate([
        { $match: { sellerId: seller.sellerId } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      this.listings.find({ sellerId: seller.sellerId }).select('documents status oneWay instantBook').lean(),
    ]);
    const listingCounts: Record<string, number> = Object.fromEntries(byStatus.map((r: any) => [r._id, r.count]));
    const soon = Date.now() + 30 * 86_400_000;
    let expiringDocuments = 0;
    let expiredDocuments = 0;
    let instantBookListings = 0;
    let oneWayListings = 0;
    for (const row of rows as any[]) {
      if (row.instantBook) instantBookListings += 1;
      if (row.oneWay?.enabled) oneWayListings += 1;
      for (const doc of row.documents ?? []) {
        if (!doc.expiry) continue;
        const t = new Date(doc.expiry).getTime();
        if (t < Date.now()) expiredDocuments += 1;
        else if (t < soon) expiringDocuments += 1;
      }
    }
    return {
      seller: {
        sellerId: seller.sellerId,
        displayName: seller.displayName,
        type: seller.type,
        status: seller.status,
        statusReason: seller.statusReason,
        marketplaceEnabled: seller.marketplaceEnabled,
        rating: seller.rating,
      },
      marketplaceEnabled: Boolean(seller.marketplaceEnabled),
      listingCounts,
      totalListings: Object.values(listingCounts).reduce((a, b) => a + b, 0),
      instantBookListings,
      oneWayListings,
      expiringDocuments,
      expiredDocuments,
    };
  }

  /** Seller earnings, statement and settlement history (Wave E). */
  earnings(user: AuthUser) {
    return this.ledger.sellerEarnings(user);
  }

  // ---- tenant opt-in -------------------------------------------------------

  async enableTenantSeller(user: AuthUser, body: { displayName?: string; slug?: string }) {
    if (String(user.companyId) === 'platform_global') {
      throw new BadRequestException('Platform workspace cannot be a marketplace seller');
    }
    const existing = await this.sellers.findOne({ ownerCompanyId: user.companyId, type: 'tenant' });
    if (existing) return existing;

    const slug = String(body?.slug || '').trim().toLowerCase();
    if (slug && !SLUG_RE.test(slug)) throw new BadRequestException('Invalid seller slug');
    const displayName = String(body?.displayName || '').trim().slice(0, 120);
    if (!displayName) throw new BadRequestException('displayName is required');

    const finalSlug = slug || `seller-${Date.now().toString(36)}`;
    const clash = await this.sellers.findOne({ slug: finalSlug });
    if (clash) throw new BadRequestException('Slug already in use');

    return this.sellers.create({
      sellerId: `sllr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      slug: finalSlug,
      displayName,
      type: 'tenant',
      ownerCompanyId: user.companyId,
      tenantId: user.companyId,
      status: 'draft',
      marketplaceEnabled: false,
      createdBy: user.sub,
    });
  }

  async updateTenantSellerSettings(user: AuthUser, dto: TenantMarketplaceSettingsDto) {
    const seller: any = await this.sellers.findOne({ ownerCompanyId: user.companyId, type: 'tenant' });
    if (!seller) throw new NotFoundException('Enable the marketplace first');
    if (dto.displayName !== undefined) seller.displayName = String(dto.displayName).trim().slice(0, 120);
    if (dto.pickupBranches !== undefined) seller.pickupBranches = dto.pickupBranches.map(String).slice(0, 50);
    if (dto.cancellationPolicy !== undefined) {
      seller.cancellationPolicy = normalizeCancellationPolicy(dto.cancellationPolicy);
    }
    if (dto.marketplaceEnabled !== undefined) {
      if (dto.marketplaceEnabled && !['approved', 'draft', 'pending_kyc', 'under_review'].includes(seller.status)) {
        throw new BadRequestException(`Cannot enable the marketplace while the seller is '${seller.status}'`);
      }
      seller.marketplaceEnabled = Boolean(dto.marketplaceEnabled);
    }
    await seller.save();
    invalidateMarketplaceSearchCache('seller.settings');
    await this.auditSeller(user, 'marketplace.seller.settings', seller, {
      marketplaceEnabled: seller.marketplaceEnabled,
      pickupBranches: seller.pickupBranches?.length ?? 0,
    });
    return seller;
  }

  // ---- self-service --------------------------------------------------------

  async updateMySeller(user: AuthUser, body: Record<string, any>) {
    const seller: any = await this.getMySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    const doc: any = await this.sellers.findById((seller as any)._id);
    if (body?.displayName !== undefined) doc.displayName = String(body.displayName).trim().slice(0, 120);
    if (body?.contactName !== undefined) doc.contactName = String(body.contactName).slice(0, 80);
    if (body?.phone !== undefined) doc.phone = String(body.phone).slice(0, 20);
    if (body?.address !== undefined) doc.address = body.address;
    if (body?.payoutMethod !== undefined) doc.payoutMethod = body.payoutMethod === 'upi' ? 'upi' : 'bank';
    await doc.save();
    invalidateMarketplaceSearchCache('seller.profile');
    return doc;
  }

  async requestPayoutMethod(user: AuthUser, dto: PayoutMethodDto) {
    const seller: any = await this.getMySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    const doc: any = await this.sellers.findById((seller as any)._id);
    if (dto.method === 'bank') {
      if (!dto.accountNumber || !dto.ifsc || !dto.accountHolder) {
        throw new BadRequestException('Bank payout needs accountNumber, ifsc and accountHolder');
      }
      doc.payoutMethod = 'bank';
      doc.payoutDetails = {
        method: 'bank',
        accountLast4: String(dto.accountNumber).slice(-4),
        ifsc: String(dto.ifsc).toUpperCase().slice(0, 11),
        accountHolder: String(dto.accountHolder).slice(0, 80),
        approval: 'pending',
        requestedAt: new Date(),
      };
    } else {
      if (!/^[\w.-]{2,60}@[\w.-]{2,40}$/.test(String(dto.vpa || ''))) {
        throw new BadRequestException('A valid UPI VPA is required');
      }
      doc.payoutMethod = 'upi';
      doc.payoutDetails = {
        method: 'upi',
        vpaMasked: `${String(dto.vpa).slice(0, 2)}***@${String(dto.vpa).split('@')[1] || ''}`,
        approval: 'pending',
        requestedAt: new Date(),
      };
    }
    await doc.save();
    await this.auditSeller(user, 'marketplace.seller.payout-method-request', doc, { method: doc.payoutMethod });
    return { success: true, payoutMethod: doc.payoutMethod, approval: 'pending' };
  }

  /** Admin decision on a seller's requested payout-method change. */
  async reviewPayoutMethod(actor: AuthUser, sellerId: string, decision: 'approve' | 'reject', reason?: string) {
    const seller: any = await this.sellers.findById(sellerId);
    if (!seller) throw new NotFoundException('Seller not found');
    if (seller.payoutDetails?.approval !== 'pending') {
      throw new BadRequestException('No payout-method change is pending for this seller');
    }
    if (decision === 'reject' && !reason) throw new BadRequestException('A rejection reason is required');
    seller.payoutDetails = {
      ...seller.payoutDetails,
      approval: decision === 'approve' ? 'approved' : 'rejected',
      reviewedBy: actor.sub,
      reviewedAt: new Date(),
      ...(reason ? { reviewReason: String(reason).slice(0, 300) } : {}),
    };
    await seller.save();
    await this.auditSeller(actor, `marketplace.seller.payout-method-${decision}`, seller, {
      method: seller.payoutMethod,
      reason: reason || undefined,
    });
    return { success: true, approval: seller.payoutDetails.approval };
  }

  // ---- sub-vendors ---------------------------------------------------------

  private async parentTenantSeller(user: AuthUser) {
    const parent: any = await this.sellers.findOne({ ownerCompanyId: user.companyId, type: 'tenant' });
    if (!parent) throw new BadRequestException('Enable the marketplace for your company first');
    if (parent.status !== 'approved') throw new BadRequestException('Your seller account must be approved before adding sub-vendors');
    return parent;
  }

  async createSubVendor(user: AuthUser, dto: CreateSubVendorDto) {
    const parent = await this.parentTenantSeller(user);
    const slugBase = dto.displayName.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const slug = `${slugBase || 'sub-vendor'}-${Date.now().toString(36)}`;
    const seller = await this.sellers.create({
      sellerId: `sllr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      slug,
      displayName: dto.displayName,
      legalName: dto.legalName,
      gstin: dto.gstin,
      pan: dto.pan,
      contactName: dto.contactName,
      phone: dto.phone,
      email: dto.email,
      type: 'sub_vendor',
      ownerCompanyId: user.companyId,
      tenantId: user.companyId,
      parentSellerId: String((parent as any)._id),
      status: 'pending_kyc',
      marketplaceEnabled: true,
      createdBy: user.sub,
      vendorUserIds: [],
    });

    let invite: any = null;
    if (dto.inviteEmail) {
      const vendorRole: any = await this.rolesService.ensureVendorAdminRole(user.companyId);
      invite = await this.usersService.create(user, {
        name: dto.inviteName || dto.contactName || dto.displayName,
        email: dto.inviteEmail,
        phone: dto.invitePhone || dto.phone || '0000000000',
        roleIds: [String(vendorRole._id)],
        allBranches: true,
      } as any);
      await this.sellers.updateOne({ _id: (seller as any)._id }, { $addToSet: { vendorUserIds: String(invite._id) } });
    }
    await this.auditSeller(user, 'marketplace.subvendor.create', seller, { parentSellerId: String((parent as any)._id) });
    invalidateMarketplaceSearchCache('seller.subvendor.create');
    return { seller, invite };
  }

  async listSubVendors(user: AuthUser) {
    return this.sellers.find({ ownerCompanyId: user.companyId, type: 'sub_vendor' }).sort({ createdAt: -1 }).lean();
  }

  async updateSubVendor(user: AuthUser, id: string, dto: UpdateSubVendorDto) {
    const seller: any = await this.sellers.findOne({ _id: id, ownerCompanyId: user.companyId, type: 'sub_vendor' });
    if (!seller) throw new NotFoundException('Sub-vendor not found');
    if (dto.displayName !== undefined) seller.displayName = dto.displayName;
    if (dto.contactName !== undefined) seller.contactName = dto.contactName;
    if (dto.phone !== undefined) seller.phone = dto.phone;
    if (dto.email !== undefined) seller.email = dto.email;
    if (dto.status !== undefined) {
      this.assertSellerTransition(String(seller.status), dto.status);
      const before = seller.status;
      seller.status = dto.status;
      seller.statusReason = dto.statusReason;
      seller.statusChangedAt = new Date();
      await this.auditSeller(user, 'marketplace.subvendor.status', seller, { before, reason: dto.statusReason });
    }
    await seller.save();
    invalidateMarketplaceSearchCache('seller.subvendor');
    return seller;
  }

  // ---- independent signup --------------------------------------------------

  async registerIndependentSeller(dto: RegisterSellerDto) {
    const result: any = await this.superadmin.registerTenant({
      name: dto.name,
      email: dto.email,
      phone: dto.phone,
      password: dto.password,
      companyName: dto.companyName,
      turnstileToken: dto.turnstileToken,
    });
    const companyId = result?.tenant?.companyId;
    const adminUser = result?.adminUser;
    if (!companyId || !adminUser?.id) throw new BadRequestException('Seller workspace could not be created');

    const seller = await this.sellers.create({
      sellerId: `sllr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      slug: `${dto.companyName.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'seller'}-${Date.now().toString(36)}`,
      displayName: dto.companyName,
      legalName: dto.companyName,
      gstin: dto.gstin,
      pan: dto.pan,
      contactName: dto.name,
      phone: dto.phone,
      email: dto.email,
      type: 'independent',
      ownerCompanyId: companyId,
      tenantId: companyId,
      status: 'pending_kyc',
      marketplaceEnabled: true,
      createdBy: adminUser.id,
      vendorUserIds: [adminUser.id],
    });

    // The workspace owner keeps full access in their own workspace; the role
    // label VENDOR_ADMIN decides nav and landing, not scope.
    const vendorRole: any = await this.rolesService.ensureVendorAdminRole(companyId);
    await this.rolesService.ensureVendorStaffRole(companyId);
    await this.users.updateOne({ _id: adminUser.id }, { $set: { role: 'VENDOR_ADMIN', roleIds: [String(vendorRole._id)] } });
    await this.users.db.collection('workspacememberships').updateOne(
      { userId: String(adminUser.id), companyId },
      { $set: { roleIds: [String(vendorRole._id)], updatedAt: new Date() } },
    );

    return {
      success: true,
      verificationRequired: Boolean(result.verificationRequired),
      message: result.message,
      seller: { sellerId: seller.sellerId, status: seller.status },
    };
  }

  // ---- KYC -----------------------------------------------------------------

  async getMyKyc(user: AuthUser) {
    const seller: any = await this.getMySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    return {
      status: seller.status,
      statusReason: seller.statusReason,
      kycDocs: seller.kycDocs ?? [],
      kycVerifiedAt: seller.kycVerifiedAt,
      agreementSignedAt: seller.agreementSignedAt,
    };
  }

  async submitKyc(user: AuthUser, dto: SubmitKycDto) {
    const found: any = await this.getMySeller(user);
    if (!found) throw new NotFoundException('Seller profile not found');
    const seller: any = await this.sellers.findById(found._id);
    if (!['draft', 'pending_kyc', 'rejected', 'under_review'].includes(String(seller.status))) {
      throw new BadRequestException(`KYC cannot be submitted while the seller is '${seller.status}'`);
    }
    if (!dto.docs?.length) throw new BadRequestException('At least one KYC document is required');
    if (dto.gstin) seller.gstin = String(dto.gstin).toUpperCase().slice(0, 20);
    if (dto.pan) seller.pan = String(dto.pan).toUpperCase().slice(0, 20);
    seller.kycDocs = dto.docs.map((doc) => ({
      type: String(doc.type).slice(0, 40),
      fileId: doc.fileId ? String(doc.fileId).slice(0, 200) : undefined,
      reference: doc.reference ? String(doc.reference).slice(0, 80) : undefined,
      number: doc.number ? String(doc.number).slice(0, 40) : undefined,
      expiry: doc.expiry || undefined,
      submittedAt: new Date(),
      submittedBy: user.sub,
    }));
    if (dto.agreementAccepted) {
      // Real verification through the provider-neutral gateway: local mode in
      // development, generic-http (or any vendor adapter) in production. A
      // plain checkbox alone never marks the agreement signed.
      if (!dto.agreementSignatureDataUrl) {
        throw new BadRequestException('Draw your signature to accept the seller agreement');
      }
      const documentHash = createHash('sha256')
        .update(`marketplace-seller-agreement:${seller.sellerId}:${seller.displayName}`)
        .digest('hex');
      const verification = await this.esign.verify({
        companyId: String(seller.ownerCompanyId),
        bookingId: String(seller._id),
        bookingNumber: seller.sellerId,
        contractNumber: `MKT-AGREEMENT-${seller.sellerId}`,
        documentHash,
        signatureDataUrl: dto.agreementSignatureDataUrl,
        signer: { role: 'staff', id: user.sub, name: user.name, email: user.email, phone: user.phone },
        signedAt: new Date(),
      });
      seller.agreement = {
        provider: verification.provider,
        envelopeId: verification.envelopeId,
        verified: verification.verified,
        verificationMethod: verification.verificationMethod,
        signedAt: verification.signedAt,
        certificate: verification.certificate,
      };
      seller.agreementSignedAt = new Date();
    }
    this.assertSellerTransition(String(seller.status), 'under_review');
    seller.status = 'under_review';
    seller.statusReason = undefined;
    seller.statusChangedAt = new Date();
    await seller.save();
    invalidateMarketplaceSearchCache('seller.kyc');
    await this.auditSeller(user, 'marketplace.seller.kyc-submit', seller, { documents: seller.kycDocs.length });
    return { success: true, status: seller.status };
  }

  async getKycQueue(user: AuthUser) {
    const filter: Record<string, any> = { status: { $in: ['pending_kyc', 'under_review'] } };
    if (!this.isPlatform(user)) filter.ownerCompanyId = user.companyId;
    return this.sellers.find(filter).sort({ createdAt: 1 }).limit(200).lean();
  }

  async reviewKyc(actor: AuthUser, id: string, dto: ReviewKycDto) {
    const seller: any = await this.sellers.findById(id);
    if (!seller) throw new NotFoundException('Seller not found');
    if (seller.status !== 'under_review') throw new BadRequestException('Seller is not awaiting KYC review');
    const next = dto.decision === 'approve' ? 'approved' : 'rejected';
    if (next === 'rejected' && !dto.reason) throw new BadRequestException('A rejection reason is required');
    await this.setStatus(actor, seller, next, dto.reason, `marketplace.seller.kyc-${next}`);
    return { success: true, status: seller.status };
  }

  // ---- admin lifecycle -----------------------------------------------------

  async approveSeller(actor: AuthUser, id: string) {
    const seller: any = await this.sellers.findById(id);
    if (!seller) throw new NotFoundException('Seller not found');
    return this.setStatus(actor, seller, 'approved', undefined, 'marketplace.seller.approve');
  }

  async rejectSeller(actor: AuthUser, id: string, reason?: string) {
    const seller: any = await this.sellers.findById(id);
    if (!seller) throw new NotFoundException('Seller not found');
    if (!reason) throw new BadRequestException('A rejection reason is required');
    return this.setStatus(actor, seller, 'rejected', reason, 'marketplace.seller.reject');
  }

  async suspendSeller(actor: AuthUser, id: string, reason?: string) {
    const seller: any = await this.sellers.findById(id);
    if (!seller) throw new NotFoundException('Seller not found');
    if (seller.status !== 'approved') throw new BadRequestException('Only approved sellers can be suspended');
    return this.setStatus(actor, seller, 'suspended', reason, 'marketplace.seller.suspend');
  }

  async reactivateSeller(actor: AuthUser, id: string) {
    const seller: any = await this.sellers.findById(id);
    if (!seller) throw new NotFoundException('Seller not found');
    if (seller.status !== 'suspended') throw new BadRequestException('Only suspended sellers can be reactivated');
    return this.setStatus(actor, seller, 'approved', undefined, 'marketplace.seller.reactivate');
  }

  // ---- listings ------------------------------------------------------------

  async listListings(user: AuthUser, query: { sellerId?: string; status?: string; assetClass?: string }) {
    const filter: Record<string, any> = {};
    if (!this.isPlatform(user)) {
      const scope = await this.scopeFilter(user);
      const sellers = await this.sellers.find(scope).select('sellerId').lean();
      filter.sellerId = { $in: sellers.map((s) => s.sellerId) };
    }
    if (query.sellerId) {
      // A vendor can never read another seller's rows: the intersection wins.
      if (Array.isArray(filter.sellerId?.$in) && !filter.sellerId.$in.includes(query.sellerId)) {
        throw new ForbiddenException('Seller scope does not include this seller');
      }
      filter.sellerId = query.sellerId;
    }
    if (query.status) filter.status = query.status;
    if (query.assetClass) filter.assetClass = query.assetClass;
    return this.listings.find(filter).sort({ createdAt: -1 }).limit(200).lean();
  }

  /** Vendor workspace guard: role must be a vendor role or admin-equivalent. */
  assertVendorWorkspace(user: AuthUser): void {
    const role = normalizeRole(user.role, user.isPlatformSuperAdmin);
    const allowed = ['VENDOR_ADMIN', 'VENDOR_STAFF', 'TENANT_ADMIN', 'SUPERADMIN'];
    if (!allowed.includes(String(role)) && !user.isPlatformSuperAdmin) {
      throw new ForbiddenException('Vendor workspace access only');
    }
  }
}
