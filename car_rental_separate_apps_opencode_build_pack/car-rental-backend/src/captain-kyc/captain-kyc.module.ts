import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PushModule } from '../push/push.module';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../common/audit/audit.module';
import { Rider, RiderSchema } from '../delivery/riders/schemas/rider.schema';
import {
  RiderDocumentRecord,
  RiderDocumentRecordSchema,
} from '../delivery/riders/schemas/rider-document.schema';
import { DeliveryTelemetryModule } from '../delivery/observability/delivery-telemetry.module';
import { CaptainKycAuditService } from './captain-kyc-audit.service';
import { CaptainKycCleanupService } from './captain-kyc-cleanup.service';
import { CaptainKycController } from './captain-kyc.controller';
import { CaptainKycService } from './captain-kyc.service';
import { resolveCaptainKycProviderMode } from './captain-kyc.constants';
import {
  CAPTAIN_KYC_VERIFICATION_PROVIDER,
  type IVerificationProvider,
} from './providers/verification-provider.interface';
import { ApiSathiClient } from './providers/api-sathi.client';
import { ApiSathiVerificationProvider } from './providers/api-sathi-verification.provider';
import { MockVerificationProvider } from './providers/mock-verification.provider';
import { UnavailableVerificationProvider } from './providers/unavailable-verification.provider';
import {
  CaptainKycRecord,
  CaptainKycRecordSchema,
} from './schemas/captain-kyc-record.schema';

/**
 * Captain KYC + DPDP module (Phase 0/1/2).
 *
 * Provider selection is fail-closed: `mock` (dev/staging sandbox) is used
 * only when configured/implied outside production; `live` selects API Sathi
 * when `APISATHI_API_KEY` is configured; otherwise falls back to the
 * unavailable adapter (503 KYC_PROVIDER_UNAVAILABLE). Later phases add bank
 * verification/payout gating and TTL cleanup.
 */
@Module({
  imports: [
    ConfigModule,
    AuditModule,
    DeliveryTelemetryModule,
    PushModule,
    MongooseModule.forFeature([
      { name: CaptainKycRecord.name, schema: CaptainKycRecordSchema },
      { name: Rider.name, schema: RiderSchema },
      { name: RiderDocumentRecord.name, schema: RiderDocumentRecordSchema },
    ]),
  ],
  controllers: [CaptainKycController],
  providers: [
    CaptainKycAuditService,
    CaptainKycCleanupService,
    CaptainKycService,
    {
      provide: ApiSathiClient,
      useFactory: (): ApiSathiClient => new ApiSathiClient(),
    },
    {
      provide: CAPTAIN_KYC_VERIFICATION_PROVIDER,
      inject: [ApiSathiClient, ConfigService],
      useFactory: (
        apiSathiClient?: ApiSathiClient,
        config?: ConfigService,
      ): IVerificationProvider => {
        const providerValue =
          config?.get<string>('CAPTAIN_KYC_PROVIDER') ?? process.env.CAPTAIN_KYC_PROVIDER;
        const mode = resolveCaptainKycProviderMode({
          ...process.env,
          ...(providerValue ? { CAPTAIN_KYC_PROVIDER: providerValue } : {}),
        });
        const client = apiSathiClient ?? new ApiSathiClient();
        if (mode === 'mock') return new MockVerificationProvider();
        if (mode === 'live' && client.isConfigured) {
          return new ApiSathiVerificationProvider(client);
        }
        return new UnavailableVerificationProvider();
      },
    },
  ],
  exports: [
    CaptainKycAuditService,
    CaptainKycCleanupService,
    CaptainKycService,
    ApiSathiClient,
    MongooseModule,
    CAPTAIN_KYC_VERIFICATION_PROVIDER,
  ],
})
export class CaptainKycModule {}
