import { HTTP_CODE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../common/decorators/auth.decorators';
import { RiderBearerGuard } from '../delivery/riders/rider-bearer.guard';
import { PushDevicePrincipalGuard } from '../push/push-devices.controller';
import { CaptainKycController } from './captain-kyc.controller';
import { CaptainKycModule } from './captain-kyc.module';
import { CaptainKycService } from './captain-kyc.service';
import { CaptainKycAuditService } from './captain-kyc-audit.service';
import { CaptainKycCleanupService } from './captain-kyc-cleanup.service';
import { CAPTAIN_KYC_VERIFICATION_PROVIDER } from './providers/verification-provider.interface';
import { PrivacyModule } from '../privacy/privacy.module';
import { PrivacySelfController } from '../privacy/privacy-self.controller';
import { PrivacySelfService } from '../privacy/privacy-self.service';
import { DeliveryRewardsModule } from '../delivery/rewards/delivery-rewards.module';
import { DeliveryRiderFinanceModule } from '../delivery/finance/delivery-rider-finance.module';
import { RideFinanceModule } from '../rides/finance/ride-finance.module';
import { DeliveryRidersModule } from '../delivery/riders/delivery-riders.module';

function providerTokens(moduleClass: any): any[] {
  const providers = (Reflect.getMetadata('providers', moduleClass) ?? []) as any[];
  return providers.map((entry) => (entry && typeof entry === 'object' ? entry.provide : entry));
}

function staticImports(moduleClass: any): any[] {
  const imports = (Reflect.getMetadata('imports', moduleClass) ?? []) as any[];
  return imports.filter((entry) => typeof entry === 'function');
}

function collectReachableImports(moduleClass: any): Set<any> {
  const seen = new Set<any>();
  const visit = (mod: any) => {
    for (const child of staticImports(mod)) {
      if (seen.has(child)) continue;
      seen.add(child);
      visit(child);
    }
  };
  visit(moduleClass);
  return seen;
}

describe('captain KYC / privacy module + route wiring (C9.2)', () => {
  it('wires captain KYC routes, rider bearer guard and HTTP codes', () => {
    expect(Reflect.getMetadata(PATH_METADATA, CaptainKycController)).toBe('captain/kyc');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, CaptainKycController)).toBe(true);
    expect(Reflect.getMetadata('__guards__', CaptainKycController)).toEqual([RiderBearerGuard]);
    for (const method of ['status', 'verifyVehicleDl', 'digilockerSession', 'verifyBank']) {
      expect(typeof (CaptainKycController.prototype as any)[method]).toBe('function');
    }
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, CaptainKycController.prototype.verifyVehicleDl)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, CaptainKycController.prototype.digilockerSession)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, CaptainKycController.prototype.verifyBank)).toBe(200);
  });

  it('wires privacy self-service routes with push-device principal guard and HTTP codes', () => {
    expect(Reflect.getMetadata(PATH_METADATA, PrivacySelfController)).toBe('privacy');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PrivacySelfController)).toBe(true);
    expect(Reflect.getMetadata('__guards__', PrivacySelfController)).toEqual([
      PushDevicePrincipalGuard,
    ]);
    for (const method of ['withdraw', 'createDeletion', 'deletionStatus']) {
      expect(typeof (PrivacySelfController.prototype as any)[method]).toBe('function');
    }
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, PrivacySelfController.prototype.withdraw)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, PrivacySelfController.prototype.createDeletion)).toBe(201);
  });

  it('exports CaptainKycService/Audit/Cleanup/provider from CaptainKycModule for payout and reward modules', () => {
    expect((Reflect.getMetadata('controllers', CaptainKycModule) ?? []) as any[]).toContain(
      CaptainKycController,
    );
    const providers = providerTokens(CaptainKycModule);
    expect(providers).toEqual(
      expect.arrayContaining([
        CaptainKycAuditService,
        CaptainKycCleanupService,
        CaptainKycService,
        CAPTAIN_KYC_VERIFICATION_PROVIDER,
      ]),
    );
    const exportsList = (Reflect.getMetadata('exports', CaptainKycModule) ?? []) as any[];
    expect(exportsList).toEqual(
      expect.arrayContaining([
        CaptainKycAuditService,
        CaptainKycCleanupService,
        CaptainKycService,
        CAPTAIN_KYC_VERIFICATION_PROVIDER,
      ]),
    );
    const providerFactory = (
      (Reflect.getMetadata('providers', CaptainKycModule) ?? []) as any[]
    ).find(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        entry.provide === CAPTAIN_KYC_VERIFICATION_PROVIDER,
    );
    expect(typeof providerFactory?.useFactory).toBe('function');
    const adapter = providerFactory.useFactory();
    expect(typeof adapter.verifyDl).toBe('function');
    expect(typeof adapter.verifyBankOrUpi).toBe('function');
  });

  it('keeps payout/reward/privacy modules wired to CaptainKycModule without import cycles', () => {
    const consumers = [
      RideFinanceModule,
      DeliveryRiderFinanceModule,
      DeliveryRewardsModule,
      DeliveryRidersModule,
      PrivacyModule,
    ];
    for (const consumer of consumers) {
      expect(staticImports(consumer)).toContain(CaptainKycModule);
    }
    expect((Reflect.getMetadata('providers', PrivacyModule) ?? []) as any[]).toContain(
      PrivacySelfService,
    );
    expect((Reflect.getMetadata('controllers', PrivacyModule) ?? []) as any[]).toContain(
      PrivacySelfController,
    );

    const reachableFromKyc = collectReachableImports(CaptainKycModule);
    expect(reachableFromKyc.has(CaptainKycModule)).toBe(false);
    for (const consumer of consumers) {
      expect(reachableFromKyc.has(consumer)).toBe(false);
    }
  });
});
