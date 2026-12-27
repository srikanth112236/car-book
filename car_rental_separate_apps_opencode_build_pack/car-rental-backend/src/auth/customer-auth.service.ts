import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { CounterService } from '../common/utils/counter.service';
import { EmailCredentialsService } from '../notifications/email-credentials.service';
import type {
  CustomerDevVerificationDto,
  CustomerRegisterAckDto,
  CustomerRegisterDto,
  CustomerResendVerificationDto,
} from '../delivery/contracts/delivery.dto';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VERIFICATION_TTL_MS = 24 * 3600 * 1000;
const DEV_OUTBOX_COLLECTION = 'devemailoutbox';

function normalizePhone(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
}

function isProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.NODE_ENV || '').toLowerCase() === 'production';
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * Self-serve customer account signup for the customer portal / login-to-book.
 *
 * - Keeps the workspace `/auth/register` flow untouched.
 * - Creates a CUSTOMER-role user + linked CRM customer in the target tenant.
 * - Requires email verification before customer login (enforced in
 *   AuthService.login for CUSTOMER accounts).
 * - Production fails closed when no email provider is configured; non-prod
 *   without a provider writes a clearly dev-only outbox row that can be read
 *   only through the non-production dev endpoint.
 */
@Injectable()
export class CustomerAuthService {
  private readonly logger = new Logger(CustomerAuthService.name);

  constructor(
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    @InjectModel(Tenant.name) private readonly tenants: Model<TenantDocument>,
    @InjectModel(Role.name) private readonly roles: Model<RoleDocument>,
    private readonly counters: CounterService,
    private readonly emailCredentials: EmailCredentialsService,
    @Optional() private readonly auth?: AuthService,
  ) {}

  private webBase(): string {
    return String(process.env.WEB_URL || 'http://localhost:5174')
      .split(',')[0]
      .trim()
      .replace(/\/+$/, '');
  }

  private async resolveSignupTenant(
    companySlug?: string,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<any> {
    const slugInput = String(companySlug ?? '').trim().toLowerCase();
    const envSlug = String(process.env.CUSTOMER_SIGNUP_COMPANY_SLUG ?? '').trim().toLowerCase();
    const envId = String(process.env.CUSTOMER_SIGNUP_COMPANY_ID ?? '').trim();
    const slug = slugInput || envSlug;
    let tenant: any;
    if (slug) {
      tenant = await this.tenants.findOne({ slug }).lean();
    } else {
      const fallback = isProduction(env) ? '' : 'comp_demo_seed01';
      const companyId = envId || fallback;
      if (!companyId) {
        throw new BadRequestException({
          code: 'SIGNUP_COMPANY_REQUIRED',
          message: 'Open customer signup from a workspace link (company) to continue.',
        });
      }
      tenant = await this.tenants.findOne({ companyId }).lean();
    }
    if (!tenant?.companyId) {
      throw new BadRequestException({
        code: 'SIGNUP_COMPANY_NOT_FOUND',
        message: 'Customer signup workspace was not found. Check the signup link.',
      });
    }
    if (['suspended', 'expired_wiped', 'deleted'].includes(String(tenant.status || ''))) {
      throw new ForbiddenException({
        code: 'SIGNUP_COMPANY_UNAVAILABLE',
        message: 'This workspace is not accepting new customer accounts right now.',
      });
    }
    return tenant;
  }

  private async ensureMailReadyOrDevOutbox(env: NodeJS.ProcessEnv): Promise<boolean> {
    const configured = await this.emailCredentials.emailConfigured();
    if (configured) return true;
    if (isProduction(env)) {
      throw new ServiceUnavailableException({
        code: 'EMAIL_PROVIDER_NOT_CONFIGURED',
        message: 'Email verification is temporarily unavailable. Please try again later.',
      });
    }
    return false;
  }

  private async storeDevOutbox(
    email: string,
    token: string,
    verificationUrl: string,
    companyId: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.users.db.collection(DEV_OUTBOX_COLLECTION).updateOne(
      { email, purpose: 'customer_verification' },
      {
        $set: {
          email,
          purpose: 'customer_verification',
          token,
          verificationUrl,
          companyId,
          expiresAt,
          createdAt: new Date(),
        },
      },
      { upsert: true },
    );
  }

  private async deliverVerification(
    email: string,
    name: string,
    token: string,
    verificationUrl: string,
    companyId: string,
    expiresAt: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    const configured = await this.emailCredentials.emailConfigured();
    if (configured) {
      try {
        await this.emailCredentials.sendCustomerVerificationStrict(email, name, verificationUrl);
        return;
      } catch (err: any) {
        this.logger.warn(`customer verification email delivery failed: ${err?.message || err}`);
        if (isProduction(env)) {
          throw new ServiceUnavailableException({
            code: 'EMAIL_DELIVERY_UNAVAILABLE',
            message: 'Email verification could not be sent right now. Please try again later.',
          });
        }
        // Non-production with a broken provider still records a labelled dev outbox
        // entry so local/E2E can continue without fabricating delivery.
        await this.storeDevOutbox(email, token, verificationUrl, companyId, expiresAt);
        return;
      }
    }
    if (isProduction(env)) {
      throw new ServiceUnavailableException({
        code: 'EMAIL_PROVIDER_NOT_CONFIGURED',
        message: 'Email verification is temporarily unavailable. Please try again later.',
      });
    }
    await this.storeDevOutbox(email, token, verificationUrl, companyId, expiresAt);
  }

  async register(
    dto: CustomerRegisterDto,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<CustomerRegisterAckDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Signup body is required');
    const fullName = String(dto.fullName ?? '').trim().replace(/\s+/g, ' ');
    if (fullName.length < 2 || fullName.length > 120) {
      throw new BadRequestException('fullName must be between 2 and 120 characters');
    }
    const email = String(dto.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 160) {
      throw new BadRequestException('email must be a valid email address');
    }
    const phone = normalizePhone(dto.phone);
    if (!/^[6-9][0-9]{9}$/.test(phone)) {
      throw new BadRequestException('phone must be a 10-digit Indian mobile number');
    }
    const password = String(dto.password ?? '');
    if (password.length < 8 || password.length > 128) {
      throw new BadRequestException('password must be between 8 and 128 characters');
    }
    if (!/(?=.*[A-Za-z])(?=.*\d)/.test(password)) {
      throw new BadRequestException('password must contain at least one letter and one number');
    }
    if (dto.termsAccepted !== true) {
      throw new BadRequestException('termsAccepted must be true');
    }

    // Fail closed in production before creating any partial records.
    await this.ensureMailReadyOrDevOutbox(env);
    const tenant = await this.resolveSignupTenant(dto.companySlug, env);
    const companyId = String(tenant.companyId);

    const existingUser: any = await this.users
      .findOne({ companyId, email })
      .select('_id')
      .lean();
    const existingCustomer: any = await this.customers
      .findOne({
        companyId,
        status: { $ne: 'deleted' },
        $or: [{ email }, { phone }],
      })
      .select('_id')
      .lean();
    if (existingUser || existingCustomer) {
      throw new ConflictException({
        code: 'CUSTOMER_ALREADY_EXISTS',
        message:
          'An account or customer profile already exists for this email or mobile number. Sign in or reset your password instead.',
      });
    }

    let customer: any = null;
    let user: any = null;
    try {
      const customerNumber = await this.counters.next(`customer:${companyId}`, 'CU-', 6);
      customer = await this.customers.create({
        companyId,
        customerNumber,
        name: fullName,
        phone,
        email,
        tags: ['self_signup'],
        status: 'active',
        referralCode: `REF-${customerNumber}`,
        dpdpConsentGiven: true,
        dpdpConsentAt: new Date(),
      });

      const customerRole: any = await this.roles
        .findOne({ companyId, name: { $regex: /^customer$/i }, status: { $ne: 'deleted' } })
        .select('_id')
        .lean();
      const passwordHash = await bcrypt.hash(password, 10);
      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);
      user = await this.users.create({
        companyId,
        name: fullName,
        email,
        phone,
        passwordHash,
        role: 'CUSTOMER',
        roleIds: customerRole?._id ? [String(customerRole._id)] : [],
        status: 'active',
        emailVerified: false,
        emailVerificationTokenHash: sha256(token),
        emailVerificationExpiresAt: expiresAt,
        customerId: String(customer._id),
        allBranches: true,
        mustChangePassword: false,
        isTemporaryPassword: false,
        dpdpConsentGiven: true,
        dpdpConsentAt: new Date(),
      });
      await this.customers.updateOne(
        { _id: customer._id, companyId },
        { $set: { userId: String(user._id) } },
      );
      const verificationUrl = `${this.webBase()}/verify-email?token=${token}&next=${encodeURIComponent('/customer/login')}`;
      await this.deliverVerification(
        email,
        fullName,
        token,
        verificationUrl,
        companyId,
        expiresAt,
        env,
      );
      return {
        success: true,
        verificationRequired: true,
        message:
          'Customer account created. Check your email for the verification link before signing in.',
      };
    } catch (err: any) {
      if (user?._id) await this.users.deleteOne({ _id: user._id }).catch(() => null);
      if (customer?._id) await this.customers.deleteOne({ _id: customer._id }).catch(() => null);
      if (err instanceof HttpException) throw err;
      if (err?.code === 11000) {
        throw new ConflictException({
          code: 'CUSTOMER_ALREADY_EXISTS',
          message: 'An account or customer profile already exists for this email or mobile number.',
        });
      }
      throw err;
    }
  }

  async resendVerification(
    dto: CustomerResendVerificationDto,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<CustomerRegisterAckDto> {
    const email = String(dto?.email ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email) || email.length > 160) {
      throw new BadRequestException('email must be a valid email address');
    }
    await this.ensureMailReadyOrDevOutbox(env);
    const tenant = await this.resolveSignupTenant(dto.companySlug, env);
    const companyId = String(tenant.companyId);
    const user: any = await this.users
      .findOne({ companyId, email, role: 'CUSTOMER' })
      .select('_id name status emailVerified')
      .lean();
    if (user && user.status === 'active' && user.emailVerified === false) {
      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS);
      await this.users.updateOne(
        { _id: user._id, companyId },
        {
          $set: {
            emailVerificationTokenHash: sha256(token),
            emailVerificationExpiresAt: expiresAt,
          },
        },
      );
      try {
        const verificationUrl = `${this.webBase()}/verify-email?token=${token}&next=${encodeURIComponent('/customer/login')}`;
        await this.deliverVerification(
          email,
          String(user.name || 'Customer'),
          token,
          verificationUrl,
          companyId,
          expiresAt,
          env,
        );
      } catch (err) {
        if (err instanceof HttpException) throw err;
        throw new ServiceUnavailableException({
          code: 'EMAIL_DELIVERY_UNAVAILABLE',
          message: 'Email verification could not be sent right now. Please try again later.',
        });
      }
    }
    return {
      success: true,
      verificationRequired: true,
      message: 'If an unverified customer account exists for this email, a verification link has been sent.',
    };
  }

  async getDevVerification(
    rawEmail: string | undefined,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<CustomerDevVerificationDto> {
    if (isProduction(env)) {
      throw new NotFoundException('Not found');
    }
    const email = String(rawEmail ?? '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw new BadRequestException('email is required');
    const row: any = await this.users.db
      .collection(DEV_OUTBOX_COLLECTION)
      .findOne({ email, purpose: 'customer_verification' });
    if (!row?.token) throw new NotFoundException('No dev verification email found for this address');
    const expiresAt = row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw new NotFoundException('Dev verification email has expired');
    }
    return {
      email,
      token: String(row.token),
      verificationUrl: String(row.verificationUrl),
      expiresAt: expiresAt.toISOString(),
    };
  }

  async checkPhoneRegistered(rawPhone: string, companyId?: string) {
    const phone = normalizePhone(rawPhone);
    if (!/^[6-9][0-9]{9}$/.test(phone)) {
      return { registered: false, active: false };
    }
    const cleanCompany = String(companyId ?? '').trim();
    const user: any = await this.users.findOne({
      phone: { $in: [phone, `+91${phone}`] },
      ...(cleanCompany ? { companyId: cleanCompany } : {}),
    });
    return {
      registered: Boolean(user),
      active: user ? user.status === 'active' : false,
    };
  }

  async requestPhoneOtp(rawPhone: string, companyId?: string, env: NodeJS.ProcessEnv = process.env) {
    if (isProduction(env)) {
      throw new ServiceUnavailableException(
        'Phone OTP login is unavailable because no SMS or WhatsApp provider is configured. Please sign in with email and password.',
      );
    }
    const phone = normalizePhone(rawPhone);
    if (!/^[6-9][0-9]{9}$/.test(phone)) {
      throw new BadRequestException('Enter a valid 10-digit Indian mobile number.');
    }
    const cleanCompany = String(companyId ?? '').trim();
    const user: any = await this.users.findOne({
      phone: { $in: [phone, `+91${phone}`] },
      ...(cleanCompany ? { companyId: cleanCompany } : {}),
    });
    if (!user || user.status !== 'active') {
      // Uniform response avoids revealing whether a phone number is registered or active.
      return {
        success: true,
        expiresInSec: 300,
      };
    }
    const otpCompanyId = cleanCompany || String(user.companyId);
    const devCode = !isProduction(env) ? String(env?.DELIVERY_DEV_OTP_CODE || '').trim() : '';
    const otp = /^[0-9]{4,6}$/.test(devCode) ? devCode : String(crypto.randomInt(100000, 1000000));
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    await this.users.db.collection('customer_otp_requests').updateOne(
      { companyId: otpCompanyId, phone },
      {
        $set: {
          companyId: otpCompanyId,
          phone,
          userId: String(user._id),
          otpHash: sha256(otp),
          attempts: 0,
          expiresAt,
          updatedAt: new Date(),
        },
      },
      { upsert: true },
    );
    return {
      success: true,
      expiresInSec: 300,
      ...(isProduction(env) ? {} : { devOtp: otp }),
    };
  }

  async verifyPhoneOtp(rawPhone: string, rawOtp: string, companyId?: string) {
    const phone = normalizePhone(rawPhone);
    const otp = String(rawOtp ?? '').trim();
    const cleanCompany = String(companyId ?? '').trim();
    if (!cleanCompany) {
      throw new BadRequestException('companyId is required.');
    }
    if (!/^[6-9][0-9]{9}$/.test(phone) || !/^[0-9]{4,6}$/.test(otp)) {
      throw new BadRequestException('Valid mobile number and OTP are required.');
    }
    const collection = this.users.db.collection('customer_otp_requests');
    const record: any = await collection.findOne({ companyId: cleanCompany, phone });
    if (!record) {
      throw new UnauthorizedException('Invalid OTP. Check the code and try again.');
    }
    const expiresAt = record.expiresAt instanceof Date ? record.expiresAt : new Date(record.expiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      await collection.deleteOne({ companyId: cleanCompany, phone });
      throw new UnauthorizedException('OTP expired. Request a new code.');
    }
    const MAX_OTP_ATTEMPTS = 5;
    const attempts = Number(record.attempts ?? 0);
    if (attempts >= MAX_OTP_ATTEMPTS) {
      throw new UnauthorizedException('Too many invalid OTP attempts. Request a new code.');
    }
    const expectedHash = Buffer.from(String(record.otpHash ?? ''), 'hex');
    const providedHash = Buffer.from(sha256(otp), 'hex');
    const otpMatches =
      expectedHash.length > 0 &&
      expectedHash.length === providedHash.length &&
      crypto.timingSafeEqual(expectedHash, providedHash);
    if (!otpMatches) {
      await collection.updateOne(
        { companyId: cleanCompany, phone },
        { $inc: { attempts: 1 }, $set: { updatedAt: new Date() } },
      );
      if (attempts + 1 >= MAX_OTP_ATTEMPTS) {
        throw new UnauthorizedException('Too many invalid OTP attempts. Request a new code.');
      }
      throw new UnauthorizedException('Invalid OTP. Check the code and try again.');
    }
    await collection.deleteOne({ companyId: cleanCompany, phone });

    const user: any = await this.users.findOne({
      phone: { $in: [phone, `+91${phone}`] },
      companyId: cleanCompany,
      role: 'CUSTOMER',
      status: 'active',
    });
    if (!user) {
      throw new UnauthorizedException('Account not found. Please register first, then sign in.');
    }
    if (user.phoneVerified !== true) {
      user.phoneVerified = true;
      await user.save();
    }
    if (!this.auth) {
      throw new ServiceUnavailableException('Auth service unavailable');
    }
    return this.auth.issueSessionForCustomerUser(user);
  }
}
