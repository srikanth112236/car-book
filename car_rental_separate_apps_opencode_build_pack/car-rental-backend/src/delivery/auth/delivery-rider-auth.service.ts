import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  DELIVERY_OTP_PATTERN,
  DELIVERY_PHONE_PATTERN,
  type DeliveryActionAckDto,
} from '../contracts/common.dto';
import type {
  RiderForgotPasswordDto,
  RiderLogoutDto,
  RiderOtpRequestDto,
  RiderOtpVerifyDto,
  RiderPasswordLoginDto,
  RiderPasswordRegisterDto,
  RiderRefreshDto,
  RiderResetPasswordDto,
} from '../contracts/rider.dto';
import type {
  RiderAuthSessionDto,
  RiderOtpRequestResultDto,
} from '../contracts/response.dto';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { Rider, RiderDocument } from '../riders/schemas/rider.schema';
import {
  RiderDevice,
  RiderDeviceDocument,
} from '../riders/schemas/rider-device.schema';

export interface RiderAuthOptions {
  // Optional only for first-time login/registration ambiguity resolution.
  companyId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export const DELIVERY_RIDER_OTP_DEFAULT_TTL_SECONDS = 300;
export const DELIVERY_RIDER_OTP_MIN_TTL_SECONDS = 60;
export const DELIVERY_RIDER_OTP_MAX_TTL_SECONDS = 900;
export const DELIVERY_RIDER_OTP_DEFAULT_RESEND_SECONDS = 60;
export const DELIVERY_RIDER_OTP_MIN_RESEND_SECONDS = 15;
export const DELIVERY_RIDER_OTP_MAX_RESEND_SECONDS = 300;
export const DELIVERY_RIDER_OTP_DEFAULT_MAX_ATTEMPTS = 5;
export const DELIVERY_RIDER_OTP_MIN_MAX_ATTEMPTS = 3;
export const DELIVERY_RIDER_OTP_MAX_MAX_ATTEMPTS = 10;
export const DELIVERY_RIDER_REFRESH_DEFAULT_TTL_DAYS = 30;
export const DELIVERY_RIDER_REFRESH_MIN_TTL_DAYS = 1;
export const DELIVERY_RIDER_REFRESH_MAX_TTL_DAYS = 90;
export const DELIVERY_RIDER_ACCESS_DEFAULT_TTL_SECONDS = 15 * 60;
export const DELIVERY_RIDER_ACCESS_MIN_TTL_SECONDS = 60;
export const DELIVERY_RIDER_ACCESS_MAX_TTL_SECONDS = 60 * 60;
export const RIDER_OTP_RESEND_PURPOSE = 'rider_login';

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isProduction(env: NodeJS.ProcessEnv | undefined): boolean {
  return String(env?.NODE_ENV || process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

export function resolveRiderOtpTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_RIDER_OTP_TTL_SEC', DELIVERY_RIDER_OTP_DEFAULT_TTL_SECONDS),
    DELIVERY_RIDER_OTP_MIN_TTL_SECONDS,
    DELIVERY_RIDER_OTP_MAX_TTL_SECONDS,
  );
}

export function resolveRiderOtpResendSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_RIDER_OTP_RESEND_SEC', DELIVERY_RIDER_OTP_DEFAULT_RESEND_SECONDS),
    DELIVERY_RIDER_OTP_MIN_RESEND_SECONDS,
    DELIVERY_RIDER_OTP_MAX_RESEND_SECONDS,
  );
}

export function resolveRiderOtpMaxAttempts(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_RIDER_OTP_MAX_ATTEMPTS', DELIVERY_RIDER_OTP_DEFAULT_MAX_ATTEMPTS),
    DELIVERY_RIDER_OTP_MIN_MAX_ATTEMPTS,
    DELIVERY_RIDER_OTP_MAX_MAX_ATTEMPTS,
  );
}

export function resolveRiderRefreshTtlDays(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_RIDER_REFRESH_TTL_DAYS', DELIVERY_RIDER_REFRESH_DEFAULT_TTL_DAYS),
    DELIVERY_RIDER_REFRESH_MIN_TTL_DAYS,
    DELIVERY_RIDER_REFRESH_MAX_TTL_DAYS,
  );
}

export function resolveRiderAccessTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  return clamp(
    envInt(env, 'DELIVERY_RIDER_ACCESS_TTL_SECONDS', DELIVERY_RIDER_ACCESS_DEFAULT_TTL_SECONDS),
    DELIVERY_RIDER_ACCESS_MIN_TTL_SECONDS,
    DELIVERY_RIDER_ACCESS_MAX_TTL_SECONDS,
  );
}

/** Keyed OTP hashing secret; production fails closed when unset. */
export function resolveRiderOtpSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured =
    env.DELIVERY_RIDER_OTP_SECRET ||
    env.DELIVERY_QUOTE_SECRET ||
    env.DELIVERY_TRACKING_SECRET ||
    env.JWT_ACCESS_SECRET;
  if (configured) return String(configured);
  if (isProduction(env)) {
    throw new ServiceUnavailableException('DELIVERY_RIDER_OTP_SECRET is not configured');
  }
  return 'dev-delivery-rider-otp-secret';
}

export function resolveRiderAccessSecret(
  config: ConfigService | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configured = config?.get?.<string>('app.jwtAccessSecret') || env.JWT_ACCESS_SECRET;
  if (configured) return String(configured);
  if (isProduction(env)) {
    throw new ServiceUnavailableException('JWT_ACCESS_SECRET is not configured');
  }
  return 'wheelhouse-dev-secret-change-me';
}

export function hashRiderOtp(
  input: { companyId: string; phone: string; requestId: string; otp: string },
  env: NodeJS.ProcessEnv = process.env,
): string {
  return createHmac('sha256', resolveRiderOtpSecret(env))
    .update(`${input.companyId}|${input.phone}|${input.requestId}|${input.otp}`)
    .digest('hex');
}

export function verifyRiderOtpHash(
  input: { companyId: string; phone: string; requestId: string; otp: string },
  expectedHash: string,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const expected = Buffer.from(hashRiderOtp(input, env), 'hex');
  const provided = Buffer.from(String(expectedHash || ''), 'hex');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

export function hashRiderRefreshToken(token: string): string {
  return createHash('sha256').update(String(token)).digest('hex');
}

function generateRiderRefreshToken(): string {
  return `rrt_${randomBytes(32).toString('base64url')}`;
}

function generateRiderId(now: Date): string {
  return `rider_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function maskPhone(phone: string): string {
  const digits = String(phone || '');
  return digits.length >= 4 ? `${digits.slice(0, 2)}******${digits.slice(-2)}` : '******';
}

function validatePhone(phoneRaw: unknown): string {
  const phone = String(phoneRaw ?? '').trim();
  if (!DELIVERY_PHONE_PATTERN.test(phone)) {
    throw new BadRequestException('phone must be a 10-digit Indian mobile number');
  }
  return phone;
}

function validateDeviceId(deviceIdRaw: unknown): string {
  const deviceId = String(deviceIdRaw ?? '').trim();
  if (deviceId.length < 4 || deviceId.length > 120) {
    throw new BadRequestException('deviceId must be 4-120 characters');
  }
  return deviceId;
}

function validateOtp(otpRaw: unknown): string {
  const otp = String(otpRaw ?? '').trim();
  if (!DELIVERY_OTP_PATTERN.test(otp)) {
    throw new BadRequestException('otp must be 4-6 digits');
  }
  return otp;
}

/**
 * Rider authentication namespace (Chunk 5.1 / Plan Section 11.2).
 *
 * - Phone OTP login with hashed-at-rest single-use OTP, TTL, resend cooldown
 *   and per-OTP attempt limit; dev OTP provider supplies deterministic fixture
 *   codes outside production, production fails closed through provider config.
 * - Short-lived rider-namespace access JWT (`kind: rider`) and opaque rotating
 *   refresh tokens stored hash-only on the bound `riderdevices` session row.
 * - Refresh rotation is atomic and single-use; old/replayed tokens are rejected.
 * - Logout revokes current device or all devices (clears refresh + push tokens).
 * - Never issues or accepts staff cookies; staff tokens are rejected by
 *   RiderBearerGuard and rider tokens are rejected by the staff JwtAuthGuard.
 */
@Injectable()
export class RiderAuthService {
  constructor(
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderDevice.name) private readonly devices: Model<RiderDeviceDocument>,
    private readonly providers: DeliveryProvidersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  private now(options: RiderAuthOptions): Date {
    return options.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  }

  private env(options: RiderAuthOptions): NodeJS.ProcessEnv {
    return options.env ?? process.env;
  }

  private async writeAudit(
    action: string,
    companyId: string,
    actorId: string,
    entityId: string,
    after: Record<string, any>,
  ): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write({
        companyId,
        actorId,
        action,
        entity: 'rider.auth',
        entityId,
        after,
      });
    } catch {
      /* audit is additive */
    }
  }

  /**
   * Resolve the rider company for phone-first login:
   * 1. explicit query companyId; 2. existing rider phone match (must be unique
   * unless companyId passed); 3. single tenant in `tenants`; 4. env default.
   */
  private async resolveCompanyForPhone(
    phone: string,
    explicitCompanyId: string | undefined,
    env: NodeJS.ProcessEnv,
  ): Promise<string> {
    const explicit = String(explicitCompanyId ?? '').trim();
    if (explicit) return explicit;

    const riders: any[] = (await this.riders.find({ phone }).lean()) ?? [];
    const companyIds = [
      ...new Set(riders.map((row) => String(row?.companyId ?? '').trim()).filter(Boolean)),
    ];
    if (companyIds.length === 1) return companyIds[0];
    if (companyIds.length > 1) {
      throw new BadRequestException({
        code: 'RIDER_COMPANY_REQUIRED',
        message: 'Multiple rider accounts use this phone; pass companyId to select the workspace',
      });
    }

    try {
      const collection = this.connection?.db?.collection?.('tenants');
      if (collection) {
        const tenantRows: any[] = await collection
          .find({}, { projection: { companyId: 1 } })
          .limit(2)
          .toArray();
        const tenantIds = [
          ...new Set(tenantRows.map((row) => String(row?.companyId ?? '').trim()).filter(Boolean)),
        ];
        if (tenantIds.length === 1) return tenantIds[0];
        if (tenantIds.length > 1) {
          throw new BadRequestException({
            code: 'RIDER_COMPANY_REQUIRED',
            message: 'Pass companyId (or workspace slug context) to start rider login',
          });
        }
      }
    } catch (error: any) {
      if (error instanceof BadRequestException) throw error;
      /* tenant lookup is optional (unit tests / stripped deployments) */
    }

    const envDefault = String(
      env.DELIVERY_RIDER_DEFAULT_COMPANY_ID || env.SEED_COMPANY_ID || '',
    ).trim();
    if (envDefault) return envDefault;
    throw new BadRequestException({
      code: 'RIDER_COMPANY_REQUIRED',
      message: 'companyId is required to start rider login',
    });
  }

  private generateOtp(env: NodeJS.ProcessEnv): string {
    const provider: any = this.providers?.otp;
    if (provider?.devMode && typeof provider.fixtureCode === 'function') {
      const fixture = String(provider.fixtureCode() ?? '').trim();
      if (DELIVERY_OTP_PATTERN.test(fixture)) return fixture;
    }
    return String(randomInt(0, 1_000_000)).padStart(6, '0');
  }

  async requestOtp(
    dto: RiderOtpRequestDto,
    options: RiderAuthOptions = {},
  ): Promise<RiderOtpRequestResultDto> {
    const phone = validatePhone(dto?.phone);
    const deviceId = validateDeviceId(dto?.deviceId);
    const channel = dto?.channel === 'whatsapp' ? 'whatsapp' : 'sms';
    const now = this.now(options);
    const env = this.env(options);
    const companyId = await this.resolveCompanyForPhone(phone, options.companyId, env);

    let rider: any = plain(
      await this.riders.findOne({ companyId, phone }).lean(),
    );
    if (rider && String(rider.status) === 'blocked') {
      throw new ForbiddenException({
        code: 'RIDER_BLOCKED',
        message: 'Rider account is blocked; contact support',
      });
    }

    const resendAfterSec = resolveRiderOtpResendSeconds(env);
    if (rider?.authOtpLastRequestAt) {
      const lastRequestAt = new Date(rider.authOtpLastRequestAt).getTime();
      const elapsed = now.getTime() - lastRequestAt;
      if (Number.isFinite(lastRequestAt) && elapsed >= 0 && elapsed < resendAfterSec * 1000) {
        const retryAfterSec = Math.max(1, Math.ceil((resendAfterSec * 1000 - elapsed) / 1000));
        throw new HttpException(
          {
            code: 'RIDER_OTP_COOLDOWN',
            message: `Wait ${retryAfterSec}s before requesting another OTP`,
            retryAfterSec,
            statusCode: 429,
          },
          429,
        );
      }
    }

    const ttlSeconds = resolveRiderOtpTtlSeconds(env);
    const otp = this.generateOtp(env);
    const requestId = `rotp_${randomBytes(12).toString('hex')}`;
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const otpHash = hashRiderOtp({ companyId, phone, requestId, otp }, env);

    // Provider failure (including production fail-closed) happens before any OTP
    // state is persisted; raw OTP is never logged or stored.
    await this.providers.otp.sendOtp({
      phone,
      code: otp,
      channel,
      purpose: RIDER_OTP_RESEND_PURPOSE,
    });

    const otpSet = {
      authOtpRequestId: requestId,
      authOtpHash: otpHash,
      authOtpExpiresAt: expiresAt,
      authOtpAttempts: 0,
      authOtpDeviceId: deviceId,
      authOtpChannel: channel,
      authOtpSentAt: now,
      authOtpLastRequestAt: now,
    };
    let riderId = rider?.riderId ? String(rider.riderId) : '';
    if (!rider) {
      riderId = generateRiderId(now);
      try {
        await this.riders.create({
          riderId,
          companyId,
          phone,
          status: 'pending_kyc',
          onboardingStatus: 'pending_kyc',
          kycStatus: 'pending',
          ...otpSet,
        });
      } catch (error: any) {
        if (error?.code === 11000) {
          const existing: any = plain(
            await this.riders.findOne({ companyId, phone }).lean(),
          );
          if (!existing) throw error;
          if (String(existing.status) === 'blocked') {
            throw new ForbiddenException({
              code: 'RIDER_BLOCKED',
              message: 'Rider account is blocked; contact support',
            });
          }
          riderId = String(existing.riderId);
          await this.riders.updateOne(
            { companyId, riderId },
            { $set: otpSet, $unset: { authOtpConsumedAt: 1 } },
          );
        } else {
          throw error;
        }
      }
    } else {
      await this.riders.updateOne(
        { companyId, riderId },
        { $set: otpSet, $unset: { authOtpConsumedAt: 1 } },
      );
    }

    await this.writeAudit('delivery.rider.otp_requested', companyId, riderId, riderId, {
      phoneMasked: maskPhone(phone),
      deviceId,
      channel,
      requestId,
      expiresAt: expiresAt.toISOString(),
    });
    return {
      requestId,
      expiresAt: expiresAt.toISOString(),
      channel,
      resendAfterSec,
    };
  }

  private async upsertDeviceSession(input: {
    companyId: string;
    riderId: string;
    deviceId: string;
    refreshTokenHash: string;
    refreshTokenExpiresAt: Date;
    now: Date;
    deviceInfo?: string;
  }): Promise<any> {
    const setFields: Record<string, any> = {
      companyId: input.companyId,
      riderId: input.riderId,
      deviceId: input.deviceId,
      status: 'active',
      lastSeenAt: input.now,
      lastLoginAt: input.now,
      refreshTokenHash: input.refreshTokenHash,
      refreshTokenExpiresAt: input.refreshTokenExpiresAt,
      refreshTokenIssuedAt: input.now,
      ...(input.deviceInfo ? { deviceInfo: String(input.deviceInfo).slice(0, 300) } : {}),
    };
    const update = {
      $set: setFields,
      $setOnInsert: { platform: 'pwa', pushStatus: 'none' },
      $unset: { revokedAt: 1, revocationReason: 1 },
    };
    try {
      return plain(
        await this.devices.findOneAndUpdate(
          { companyId: input.companyId, riderId: input.riderId, deviceId: input.deviceId },
          update,
          { upsert: true, new: true, setDefaultsOnInsert: true },
        ),
      );
    } catch (error: any) {
      if (error?.code !== 11000) throw error;
      return plain(
        await this.devices.findOneAndUpdate(
          { companyId: input.companyId, riderId: input.riderId, deviceId: input.deviceId },
          update,
          { new: true },
        ),
      );
    }
  }

  private async signAccessToken(
    rider: any,
    deviceId: string,
    env: NodeJS.ProcessEnv,
  ): Promise<{ accessToken: string; expiresIn: number }> {
    const secret = resolveRiderAccessSecret(this.config, env);
    const expiresIn = resolveRiderAccessTtlSeconds(env);
    const accessToken = await this.jwt.signAsync(
      {
        kind: 'rider',
        role: 'rider',
        type: 'access',
        sub: String(rider.riderId),
        riderId: String(rider.riderId),
        companyId: String(rider.companyId),
        deviceId,
        onboardingStatus: String(rider.onboardingStatus || 'pending_kyc'),
        jti: randomBytes(8).toString('hex'),
      },
      { secret, expiresIn },
    );
    return { accessToken, expiresIn };
  }

  async verifyOtp(
    dto: RiderOtpVerifyDto,
    options: RiderAuthOptions = {},
  ): Promise<RiderAuthSessionDto> {
    const phone = validatePhone(dto?.phone);
    const otp = validateOtp(dto?.otp);
    const deviceId = validateDeviceId(dto?.deviceId);
    const now = this.now(options);
    const env = this.env(options);

    let rider: any = null;
    const explicitCompany = String(options.companyId ?? '').trim();
    if (dto?.otpRequestId) {
      const query: Record<string, any> = {
        authOtpRequestId: String(dto.otpRequestId).trim(),
        phone,
      };
      if (explicitCompany) query.companyId = explicitCompany;
      rider = plain(await this.riders.findOne(query).lean());
      if (!rider) {
        throw new BadRequestException({
          code: 'RIDER_OTP_INVALID',
          message: 'OTP request was not found, expired or already used',
        });
      }
    } else {
      const companyId = await this.resolveCompanyForPhone(phone, options.companyId, env);
      rider = plain(await this.riders.findOne({ companyId, phone }).lean());
      if (!rider) {
        throw new UnauthorizedException({
          code: 'RIDER_OTP_INVALID',
          message: 'Invalid OTP',
        });
      }
    }

    if (String(rider.status) === 'blocked') {
      throw new ForbiddenException({
        code: 'RIDER_BLOCKED',
        message: 'Rider account is blocked; contact support',
      });
    }
    if (!rider.authOtpHash || !rider.authOtpRequestId || !rider.authOtpExpiresAt) {
      throw new BadRequestException({
        code: 'RIDER_OTP_EXPIRED',
        message: 'OTP has expired or was already used; request a new code',
      });
    }
    if (rider.authOtpConsumedAt) {
      throw new BadRequestException({
        code: 'RIDER_OTP_USED',
        message: 'OTP was already used; request a new code',
      });
    }
    if (
      dto?.otpRequestId &&
      String(dto.otpRequestId).trim() !== String(rider.authOtpRequestId)
    ) {
      throw new BadRequestException({
        code: 'RIDER_OTP_INVALID',
        message: 'OTP request does not match the active challenge',
      });
    }
    if (rider.authOtpDeviceId && String(rider.authOtpDeviceId) !== deviceId) {
      throw new UnauthorizedException({
        code: 'RIDER_OTP_DEVICE_MISMATCH',
        message: 'OTP was requested for a different device',
      });
    }
    const expiresAt = new Date(rider.authOtpExpiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException({
        code: 'RIDER_OTP_EXPIRED',
        message: 'OTP has expired; request a new code',
      });
    }

    const maxAttempts = resolveRiderOtpMaxAttempts(env);
    const priorAttempts = Number(rider.authOtpAttempts ?? 0) || 0;
    if (priorAttempts >= maxAttempts) {
      await this.riders.updateOne(
        { companyId: rider.companyId, riderId: rider.riderId },
        {
          $set: { authOtpAttempts: priorAttempts },
          $unset: { authOtpHash: 1, authOtpRequestId: 1, authOtpExpiresAt: 1 },
        },
      );
      throw new HttpException(
        {
          code: 'RIDER_OTP_ATTEMPTS_EXCEEDED',
          message: 'Too many invalid OTP attempts; request a new code',
          statusCode: 429,
        },
        429,
      );
    }
    const matches = verifyRiderOtpHash(
      {
        companyId: String(rider.companyId),
        phone,
        requestId: String(rider.authOtpRequestId),
        otp,
      },
      String(rider.authOtpHash),
      env,
    );
    if (!matches) {
      const attempts = priorAttempts + 1;
      if (attempts >= maxAttempts) {
        await this.riders.updateOne(
          { companyId: rider.companyId, riderId: rider.riderId },
          {
            $set: { authOtpAttempts: attempts },
            $unset: { authOtpHash: 1, authOtpRequestId: 1, authOtpExpiresAt: 1 },
          },
        );
        throw new HttpException(
          {
            code: 'RIDER_OTP_ATTEMPTS_EXCEEDED',
            message: 'Too many invalid OTP attempts; request a new code',
            statusCode: 429,
          },
          429,
        );
      }
      await this.riders.updateOne(
        { companyId: rider.companyId, riderId: rider.riderId },
        { $set: { authOtpAttempts: attempts } },
      );
      throw new UnauthorizedException({
        code: 'RIDER_OTP_INVALID',
        message: 'Invalid OTP',
        remainingAttempts: maxAttempts - attempts,
      });
    }

    const isNewRider = !rider.phoneVerifiedAt;
    const consumed: any = await this.riders.findOneAndUpdate(
      {
        companyId: rider.companyId,
        riderId: rider.riderId,
        authOtpRequestId: String(rider.authOtpRequestId),
        authOtpHash: String(rider.authOtpHash),
      },
      {
        $set: {
          phoneVerifiedAt: rider.phoneVerifiedAt ?? now,
          lastLoginAt: now,
          lastActiveAt: now,
          authOtpConsumedAt: now,
          authOtpAttempts: 0,
          authLastDeviceId: deviceId,
        },
        $unset: {
          authOtpHash: 1,
          authOtpRequestId: 1,
          authOtpExpiresAt: 1,
          authOtpDeviceId: 1,
          authOtpChannel: 1,
          authOtpSentAt: 1,
        },
      },
      { new: true },
    );
    if (!consumed) {
      throw new BadRequestException({
        code: 'RIDER_OTP_USED',
        message: 'OTP was already used; request a new code',
      });
    }
    const riderAfter = plain(consumed) ?? {
      ...rider,
      phoneVerifiedAt: rider.phoneVerifiedAt ?? now,
      lastLoginAt: now,
    };

    const refreshToken = generateRiderRefreshToken();
    const refreshTokenExpiresAt = new Date(
      now.getTime() + resolveRiderRefreshTtlDays(env) * 24 * 3600 * 1000,
    );
    await this.upsertDeviceSession({
      companyId: String(riderAfter.companyId),
      riderId: String(riderAfter.riderId),
      deviceId,
      refreshTokenHash: hashRiderRefreshToken(refreshToken),
      refreshTokenExpiresAt,
      now,
      ...(dto.deviceInfo ? { deviceInfo: dto.deviceInfo } : {}),
    });
    const { accessToken, expiresIn } = await this.signAccessToken(riderAfter, deviceId, env);

    await this.writeAudit(
      'delivery.rider.login',
      String(riderAfter.companyId),
      String(riderAfter.riderId),
      String(riderAfter.riderId),
      {
        deviceId,
        isNewRider,
        onboardingStatus: String(riderAfter.onboardingStatus || 'pending_kyc'),
      },
    );
    return {
      accessToken,
      refreshToken,
      expiresIn,
      riderId: String(riderAfter.riderId),
      isNewRider,
      onboardingStatus: String(riderAfter.onboardingStatus || 'pending_kyc'),
    };
  }

  async refresh(
    dto: RiderRefreshDto,
    options: RiderAuthOptions = {},
  ): Promise<RiderAuthSessionDto> {
    const refreshToken = String(dto?.refreshToken ?? '').trim();
    const deviceId = validateDeviceId(dto?.deviceId);
    if (refreshToken.length < 16 || refreshToken.length > 4096) {
      throw new UnauthorizedException({
        code: 'RIDER_REFRESH_INVALID',
        message: 'Refresh token is invalid, rotated or revoked',
      });
    }
    const now = this.now(options);
    const env = this.env(options);
    const tokenHash = hashRiderRefreshToken(refreshToken);
    const device: any = plain(
      await this.devices.findOne({ deviceId, refreshTokenHash: tokenHash }).lean(),
    );
    if (!device) {
      throw new UnauthorizedException({
        code: 'RIDER_REFRESH_INVALID',
        message: 'Refresh token is invalid, expired, rotated or revoked',
      });
    }
    if (String(device.status) !== 'active' || device.revokedAt) {
      throw new UnauthorizedException({
        code: 'RIDER_REFRESH_REVOKED',
        message: 'Refresh session was revoked; log in again',
      });
    }
    const expiresAt = device.refreshTokenExpiresAt
      ? new Date(device.refreshTokenExpiresAt)
      : null;
    if (!expiresAt || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      throw new UnauthorizedException({
        code: 'RIDER_REFRESH_EXPIRED',
        message: 'Refresh token has expired; log in again',
      });
    }
    const rider: any = plain(
      await this.riders
        .findOne({ companyId: String(device.companyId), riderId: String(device.riderId) })
        .lean(),
    );
    if (!rider) {
      throw new UnauthorizedException({
        code: 'RIDER_REFRESH_INVALID',
        message: 'Rider account no longer exists',
      });
    }
    if (String(rider.status) === 'blocked') {
      await this.revokeSessions(
        { companyId: String(device.companyId), riderId: String(device.riderId), deviceId },
        now,
        'rider_blocked',
      );
      throw new ForbiddenException({
        code: 'RIDER_BLOCKED',
        message: 'Rider account is blocked; contact support',
      });
    }

    const nextRefreshToken = generateRiderRefreshToken();
    const nextExpiresAt = new Date(
      now.getTime() + resolveRiderRefreshTtlDays(env) * 24 * 3600 * 1000,
    );
    const rotated: any = await this.devices.findOneAndUpdate(
      {
        companyId: String(device.companyId),
        riderId: String(device.riderId),
        deviceId,
        status: 'active',
        refreshTokenHash: tokenHash,
      },
      {
        $set: {
          refreshTokenHash: hashRiderRefreshToken(nextRefreshToken),
          refreshTokenExpiresAt: nextExpiresAt,
          refreshTokenIssuedAt: now,
          refreshTokenRotatedAt: now,
          lastRefreshAt: now,
          lastSeenAt: now,
        },
      },
      { new: true },
    );
    if (!rotated) {
      throw new UnauthorizedException({
        code: 'RIDER_REFRESH_INVALID',
        message: 'Refresh token was already rotated or revoked',
      });
    }
    const { accessToken, expiresIn } = await this.signAccessToken(rider, deviceId, env);
    await this.writeAudit(
      'delivery.rider.refresh',
      String(device.companyId),
      String(device.riderId),
      String(device.riderId),
      { deviceId },
    );
    return {
      accessToken,
      refreshToken: nextRefreshToken,
      expiresIn,
      riderId: String(rider.riderId),
      isNewRider: false,
      onboardingStatus: String(rider.onboardingStatus || 'pending_kyc'),
    };
  }

  private async revokeSessions(
    filter: Record<string, any>,
    now: Date,
    reason: string,
  ): Promise<void> {
    await this.devices.updateMany(
      { ...filter, status: 'active' },
      {
        $set: {
          status: 'revoked',
          revokedAt: now,
          revocationReason: reason,
          pushStatus: 'none',
        },
        $unset: {
          refreshTokenHash: 1,
          refreshTokenExpiresAt: 1,
          refreshTokenIssuedAt: 1,
          refreshTokenRotatedAt: 1,
          pushSubscription: 1,
        },
      },
    );
  }

  async logout(
    actor: DeliveryRiderPrincipal,
    dto: RiderLogoutDto = {},
    options: RiderAuthOptions = {},
  ): Promise<DeliveryActionAckDto> {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) {
      throw new UnauthorizedException('Rider session is required');
    }
    const now = this.now(options);

    if (dto?.allDevices === true) {
      await this.revokeSessions({ companyId, riderId }, now, 'logout_all');
      await this.writeAudit('delivery.rider.logout', companyId, riderId, riderId, {
        allDevices: true,
      });
      return { ok: true, status: 'revoked', message: 'Logged out from all devices' };
    }

    let deviceId = String(actor.deviceId ?? '').trim();
    const refreshToken = String(dto?.refreshToken ?? '').trim();
    if (refreshToken) {
      const lookup: Record<string, any> = {
        companyId,
        riderId,
        refreshTokenHash: hashRiderRefreshToken(refreshToken),
      };
      const matched: any = plain(await this.devices.findOne(lookup).lean());
      if (matched?.deviceId) deviceId = String(matched.deviceId);
    }
    if (!deviceId) {
      throw new BadRequestException({
        code: 'RIDER_LOGOUT_DEVICE_REQUIRED',
        message: 'A bound device or refreshToken is required to log out',
      });
    }
    await this.revokeSessions({ companyId, riderId, deviceId }, now, 'logout_device');
    await this.writeAudit('delivery.rider.logout', companyId, riderId, riderId, {
      deviceId,
      allDevices: false,
    });
    return {
      ok: true,
      id: deviceId,
      status: 'revoked',
      message: 'Logged out current device',
    };
  }

  private resolvePasswordCompanyId(
    explicitCompanyId: string | undefined,
    env: NodeJS.ProcessEnv,
  ): string {
    const clean = String(explicitCompanyId ?? '').trim();
    if (clean) return clean;
    if (!isProduction(env)) return 'comp_demo_seed01';
    throw new BadRequestException({
      code: 'RIDER_COMPANY_REQUIRED',
      message: 'companyId is required for rider authentication',
    });
  }

  private async issuePasswordSession(
    riderRow: any,
    deviceId: string,
    isNewRider: boolean,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<RiderAuthSessionDto> {
    const refreshToken = generateRiderRefreshToken();
    const refreshTokenExpiresAt = new Date(
      now.getTime() + resolveRiderRefreshTtlDays(env) * 24 * 3600 * 1000,
    );
    await this.upsertDeviceSession({
      companyId: String(riderRow.companyId),
      riderId: String(riderRow.riderId),
      deviceId,
      refreshTokenHash: hashRiderRefreshToken(refreshToken),
      refreshTokenExpiresAt,
      now,
      deviceInfo: 'wheelhouse-captain-expo',
    });
    const { accessToken, expiresIn } = await this.signAccessToken(riderRow, deviceId, env);
    return {
      accessToken,
      refreshToken,
      expiresIn,
      riderId: String(riderRow.riderId),
      isNewRider,
      onboardingStatus: String(riderRow.onboardingStatus || 'registered'),
    };
  }

  async registerWithPassword(
    dto: RiderPasswordRegisterDto,
    options: RiderAuthOptions = {},
  ): Promise<RiderAuthSessionDto> {
    const env = options.env ?? process.env;
    const now = this.now(options);
    const companyId = this.resolvePasswordCompanyId(dto.companyId ?? options.companyId, env);
    const phone = String(dto.phone ?? '').trim();
    if (!DELIVERY_PHONE_PATTERN.test(phone)) {
      throw new BadRequestException('phone must be a 10-digit Indian mobile number');
    }
    const email = dto.email ? String(dto.email).trim().toLowerCase() : undefined;
    const fullName = String(dto.fullName ?? '').trim();
    const city = dto.city ? String(dto.city).trim() : undefined;
    const deviceId = validateDeviceId(dto.deviceId);
    const passwordHash = await bcrypt.hash(String(dto.password), 10);

    const existing: any = await this.riders
      .findOne({
        companyId,
        $or: [{ phone }, ...(email ? [{ email }] : [])],
      })
      .select('+passwordHash')
      .lean();

    if (existing?.passwordHash) {
      throw new ConflictException('A pilot account with this mobile or email already exists. Sign in instead.');
    }

    let riderRow: any;
    let isNewRider = true;
    if (existing) {
      isNewRider = false;
      const updated = await this.riders.findOneAndUpdate(
        { companyId, riderId: existing.riderId },
        {
          $set: {
            fullName: fullName || existing.fullName,
            ...(email ? { email } : {}),
            ...(city ? { city } : {}),
            passwordHash,
            lastLoginAt: now,
          },
        },
        { new: true },
      );
      riderRow = plain(updated) ?? existing;
    } else {
      const riderId = `rdr_${randomBytes(10).toString('hex')}`;
      const created = await this.riders.create({
        riderId,
        companyId,
        phone,
        phoneVerifiedAt: now,
        fullName,
        ...(email ? { email } : {}),
        ...(city ? { city } : {}),
        passwordHash,
        status: 'pending_kyc',
        onboardingStatus: 'registered',
        kycStatus: 'pending',
        lastLoginAt: now,
      });
      riderRow = plain(created);
    }

    await this.writeAudit('delivery.rider.registered', companyId, String(riderRow.riderId), String(riderRow.riderId), {
      deviceId,
      method: 'password',
    });
    return this.issuePasswordSession(riderRow, deviceId, isNewRider, now, env);
  }

  async loginWithPassword(
    dto: RiderPasswordLoginDto,
    options: RiderAuthOptions = {},
  ): Promise<RiderAuthSessionDto> {
    const env = options.env ?? process.env;
    const now = this.now(options);
    const companyId = this.resolvePasswordCompanyId(dto.companyId ?? options.companyId, env);
    const raw = String(dto.emailOrPhone ?? '').trim();
    const lower = raw.toLowerCase();
    const digits = raw.replace(/\D/g, '').slice(-10);
    const deviceId = validateDeviceId(dto.deviceId);

    const riderRow: any = await this.riders
      .findOne({
        companyId,
        $or: [
          { email: lower },
          ...(DELIVERY_PHONE_PATTERN.test(digits) ? [{ phone: digits }] : []),
        ],
      })
      .select('+passwordHash')
      .lean();

    if (!riderRow) {
      throw new UnauthorizedException('Account not found. Please register first, then sign in.');
    }
    if (!riderRow.passwordHash) {
      throw new UnauthorizedException('No password set yet. Sign in with Phone OTP or register a password.');
    }
    if (riderRow.status === 'blocked' || riderRow.status === 'suspended') {
      throw new ForbiddenException('Pilot account is suspended or blocked.');
    }
    const ok = await bcrypt.compare(String(dto.password ?? ''), riderRow.passwordHash);
    if (!ok) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    await this.riders.updateOne(
      { companyId, riderId: riderRow.riderId },
      { $set: { lastLoginAt: now } },
    );

    await this.writeAudit('delivery.rider.login', companyId, String(riderRow.riderId), String(riderRow.riderId), {
      deviceId,
      method: 'password',
    });
    const isNewRider = !(riderRow.fullName && String(riderRow.fullName).trim().length >= 2);
    return this.issuePasswordSession(riderRow, deviceId, isNewRider, now, env);
  }

  async forgotPassword(
    dto: RiderForgotPasswordDto,
    options: RiderAuthOptions = {},
  ): Promise<{ success: boolean; message: string }> {
    const env = options.env ?? process.env;
    const email = String(dto.email ?? '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new BadRequestException('A valid email address is required');
    }
    const companyId = String(dto.companyId ?? options.companyId ?? '').trim();
    const riderRow: any = await this.riders
      .findOne({ ...(companyId ? { companyId } : {}), email })
      .lean();

    if (riderRow) {
      const token = randomBytes(32).toString('hex');
      const tokenHash = createHash('sha256').update(token).digest('hex');
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      await this.riders.updateOne(
        { _id: riderRow._id },
        { $set: { passwordResetTokenHash: tokenHash, passwordResetExpiresAt: expiresAt } },
      );
      if (!isProduction(env)) {
        await this.riders.db.collection('dev_email_outbox').updateOne(
          { email, purpose: 'rider_password_reset' },
          {
            $set: {
              email,
              purpose: 'rider_password_reset',
              token,
              expiresAt,
              updatedAt: new Date(),
            },
          },
          { upsert: true },
        );
      }
    }
    return {
      success: true,
      message: 'If a pilot account exists for this email, a reset token has been sent.',
    };
  }

  async getDevResetToken(rawEmail?: string, env: NodeJS.ProcessEnv = process.env) {
    if (isProduction(env)) {
      throw new NotFoundException('Not found');
    }
    const email = String(rawEmail ?? '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new BadRequestException('email is required');
    }
    const row: any = await this.riders.db
      .collection('dev_email_outbox')
      .findOne({ email, purpose: 'rider_password_reset' });
    if (!row?.token) {
      throw new NotFoundException('No dev reset token found for this email');
    }
    const expiresAt = row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw new NotFoundException('Dev reset token expired');
    }
    return { email, token: String(row.token), expiresAt: expiresAt.toISOString() };
  }

  async resetPassword(dto: RiderResetPasswordDto): Promise<{ success: boolean }> {
    const cleanToken = String(dto.token ?? '').trim();
    const newPassword = String(dto.newPassword ?? '');
    if (newPassword.trim().length < 8) {
      throw new BadRequestException('New password must be at least 8 characters');
    }
    const tokenHash = createHash('sha256').update(cleanToken).digest('hex');
    const riderRow: any = await this.riders.findOne({
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { $gt: new Date() },
    });
    if (!riderRow) {
      throw new UnauthorizedException('Invalid or expired reset token');
    }
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await this.riders.updateOne(
      { _id: riderRow._id },
      {
        $set: { passwordHash },
        $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1 },
      },
    );
    return { success: true };
  }
}
