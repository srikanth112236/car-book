import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Account, AccountDocument } from './schemas/account.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { WorkspaceMembership, WorkspaceMembershipDocument } from '../auth/schemas/workspace-membership.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { AuthUser } from '../common/decorators/current-user.decorator';

@Injectable()
export class AccountsService {
  constructor(
    @InjectModel(Account.name) private accounts: Model<AccountDocument>,
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(WorkspaceMembership.name) private memberships: Model<WorkspaceMembershipDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
  ) {}

  private accountIdFor(ownerUserId: string): string {
    return `acct_${ownerUserId}`;
  }

  private async assertOwner(user: AuthUser, account: any) {
    if (String(account.ownerUserId) !== String(user.sub) && !user.isPlatformSuperAdmin) {
      const ownerMembership = await this.memberships.findOne({
        accountId: account.accountId,
        userId: String(user.sub),
        isOwner: true,
        status: 'active',
      }).lean();
      if (!ownerMembership) {
        throw new ForbiddenException('Only the account owner can manage this account');
      }
    }
  }

  async ensureForOwner(ownerUserId: string, name: string, billingEmail?: string): Promise<string> {
    const accountId = this.accountIdFor(ownerUserId);
    await this.accounts.updateOne(
      { accountId },
      {
        $setOnInsert: {
          accountId,
          ownerUserId: String(ownerUserId),
          name: name || 'My Account',
          billingEmail: billingEmail?.toLowerCase(),
          status: 'active',
        },
      },
      { upsert: true },
    );
    return accountId;
  }

  async listForUser(user: AuthUser) {
    const owner = await this.accounts
      .find({ ownerUserId: String(user.sub), status: { $ne: 'closed' } })
      .lean();
    const memberAccountIds = await this.memberships
      .find({ userId: String(user.sub), accountId: { $exists: true }, status: 'active' })
      .distinct('accountId');
    const extraAccounts = memberAccountIds.length
      ? await this.accounts
          .find({ accountId: { $in: memberAccountIds.map(String) }, status: { $ne: 'closed' } })
          .lean()
      : [];
    const byId = new Map<string, any>();
    for (const account of [...owner, ...extraAccounts]) byId.set(String(account.accountId), account);
    const accounts = [...byId.values()];

    const accountIds = accounts.map((a) => String(a.accountId));
    const workspaces = await this.tenants
      .find({
        $or: [
          { adminUserId: String(user.sub) },
          ...(accountIds.length ? [{ accountId: { $in: accountIds } }] : []),
        ],
        status: { $ne: 'deleted' },
      })
      .select('companyId accountId name status currentPlanId')
      .lean();

    const counts = await Promise.all(
      accounts.map(async (account) => {
        const tenantCount = await this.tenants.countDocuments({
          accountId: String(account.accountId),
          status: { $ne: 'deleted' },
        });
        const memberCount = await this.memberships.countDocuments({
          accountId: String(account.accountId),
          status: 'active',
        });
        return {
          ...account,
          workspaceCount: tenantCount,
          memberCount,
          isOwner: String(account.ownerUserId) === String(user.sub),
        };
      }),
    );
    return { accounts: counts, workspaces };
  }

  async update(user: AuthUser, accountId: string, dto: any) {
    const account: any = await this.accounts.findOne({ accountId });
    if (!account) throw new NotFoundException('Account not found');
    await this.assertOwner(user, account);

    const textFields = ['name', 'billingContactName', 'billingContactPhone', 'billingAddress', 'gstin'];
    for (const key of textFields) {
      if (dto?.[key] !== undefined) {
        account[key] = dto[key] ? String(dto[key]).trim().slice(0, 300) : undefined;
      }
    }
    if (dto?.billingEmail !== undefined) {
      account.billingEmail = dto.billingEmail ? String(dto.billingEmail).toLowerCase().trim().slice(0, 160) : undefined;
    }
    if (dto?.currency !== undefined) {
      account.currency = String(dto.currency || 'INR').toUpperCase().slice(0, 3);
    }
    if (dto?.billingCycle !== undefined) {
      if (!['monthly', 'quarterly', 'yearly', 'custom'].includes(dto.billingCycle)) {
        throw new BadRequestException('Invalid billing cycle');
      }
      account.billingCycle = dto.billingCycle;
    }
    await account.save();
    return account;
  }

  async backfill(user: AuthUser, accountId: string) {
    const account: any = await this.accounts.findOne({ accountId });
    if (!account) throw new NotFoundException('Account not found');
    await this.assertOwner(user, account);

    const tenants = await this.tenants
      .find({
        $or: [
          { adminUserId: String(account.ownerUserId) },
          { accountId },
        ],
        status: { $ne: 'deleted' },
      })
      .select('companyId accountId')
      .lean();
    const companyIds = tenants.map((t) => String(t.companyId));
    const tenantResult = await this.tenants.updateMany(
      { companyId: { $in: companyIds }, $or: [{ accountId: { $exists: false } }, { accountId: null }] },
      { $set: { accountId } },
    );
    const membershipResult = companyIds.length
      ? await this.memberships.updateMany(
          { companyId: { $in: companyIds }, $or: [{ accountId: { $exists: false } }, { accountId: null }] },
          { $set: { accountId } },
        )
      : { modifiedCount: 0 };
    return {
      accountId,
      linkedTenants: tenantResult.modifiedCount ?? 0,
      linkedMemberships: membershipResult.modifiedCount ?? 0,
      totalTenants: companyIds.length,
    };
  }

  async members(user: AuthUser, accountId: string): Promise<any[]> {
    const account: any = await this.accounts.findOne({ accountId }).lean();
    if (!account) throw new NotFoundException('Account not found');
    await this.assertOwner(user, account);
    const tenants = await this.tenants
      .find({ accountId, status: { $ne: 'deleted' } })
      .select('companyId name')
      .lean();
    const companyIds = tenants.map((t) => String(t.companyId));
    const memberships = await this.memberships
      .find({ companyId: { $in: companyIds }, status: 'active' })
      .select('userId companyId roleIds branchIds allBranches isOwner')
      .lean();
    const userIds = [...new Set(memberships.map((m) => String(m.userId)))];
    const users = await this.users
      .find({ _id: { $in: userIds } })
      .select('name email role status')
      .lean();
    const userMap = new Map(users.map((u) => [String(u._id), u]));
    const workspaceMap = new Map(tenants.map((t) => [String(t.companyId), t.name]));
    return memberships.map((m) => ({
      ...m,
      workspaceName: workspaceMap.get(String(m.companyId)) || m.companyId,
      user: userMap.get(String(m.userId)) || null,
    }));
  }

  async consolidate(user: AuthUser, accountId: string) {
    const account: any = await this.accounts.findOne({ accountId }).lean();
    if (!account) throw new NotFoundException('Account not found');
    await this.assertOwner(user, account);

    const tenants: any[] = await this.tenants
      .find({
        $or: [
          { accountId },
          { adminUserId: String(account.ownerUserId), accountId: { $exists: false } },
        ],
        status: { $ne: 'deleted' },
      })
      .select('companyId name status currentPlanId')
      .lean();
    const companyIds = tenants.map((t) => String(t.companyId));
    if (companyIds.length === 0) {
      return {
        account,
        tenants: [],
        members: [],
        totals: { workspaces: 0, vehicles: 0, customers: 0, bookings: 0, revenue: 0 },
      };
    }

    const [vehicles, customers, bookings, revenueAgg, memberships] = await Promise.all([
      this.vehicles.countDocuments({ companyId: { $in: companyIds } }),
      this.customers.countDocuments({ companyId: { $in: companyIds } }),
      this.bookings.countDocuments({ companyId: { $in: companyIds } }),
      this.payments.aggregate([
        { $match: { companyId: { $in: companyIds }, status: 'Paid' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
      this.memberships
        .find({ companyId: { $in: companyIds }, status: 'active' })
        .select('userId companyId roleIds isOwner')
        .lean(),
    ]);

    return {
      account,
      tenants,
      members: memberships,
      totals: {
        workspaces: tenants.length,
        vehicles,
        customers,
        bookings,
        revenue: Number(revenueAgg?.[0]?.total ?? 0),
      },
    };
  }
}
