import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { HTTP_CODE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RIDE_FEATURE_FLAG_KEY } from '../security/rides-feature-flags';
import { RideCustomerController } from './ride-customer.controller';
import { RideRiderController } from './ride-rider.controller';
import { RideAdminOpsController } from './ride-admin-ops.controller';
import { RideLifecycleModule } from './ride-lifecycle.module';
import { RideComplianceAdminController } from '../compliance/ride-compliance.admin.controller';
import { RideComplianceModule } from '../compliance/ride-compliance.module';
import { RideDisputesAdminController } from '../disputes/ride-disputes.admin.controller';
import { RideDisputesModule } from '../disputes/ride-disputes.module';
import { RideLedgerAdminController } from '../finance/ride-ledger-admin.controller';
import { RideLinkedAccountAdminController } from '../finance/ride-linked-account.admin.controller';
import { RideSettlementAdminController } from '../finance/ride-settlement.admin.controller';
import { RidePassController } from '../pass/ride-pass.controller';
import { RidePassAdminController } from '../pass/ride-pass.admin.controller';
import { RidePassModule } from '../pass/ride-pass.module';
import { RidePenaltyRiderController } from '../penalties/ride-penalty.rider.controller';
import { RidePenaltyAdminController } from '../penalties/ride-penalty.admin.controller';
import { RidePenaltiesModule } from '../penalties/ride-penalties.module';
import { RideWebhookController } from '../webhooks/ride-webhook.controller';
import { RideWebhooksModule } from '../webhooks/ride-webhooks.module';
import { RideSafetyCustomerController } from '../safety/ride-safety-customer.controller';
import { RideSafetyRiderController } from '../safety/ride-safety-rider.controller';
import { RideSosAdminController } from '../safety/ride-sos.admin.controller';
import { RideSafetyModule } from '../safety/ride-safety.module';
import { RideCustomerBearerGuard } from '../security/ride-customer-auth';
import { RideRiderBearerGuard } from '../security/ride-rider-auth';
import { RideLifecycleTickerService } from '../dispatch/ride-lifecycle.ticker';
import {
  RideTrackingController,
  parseRideTrackingCursor,
  resolveRideTrackingStreamTiming,
} from '../trip/ride-tracking.controller';

describe('rides lifecycle controllers/module wiring (Phase 2.3)', () => {
  it('wires customer portal controller to contract path, public + customer bearer guard and rides flag', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideCustomerController)).toBe('portal/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideCustomerController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideCustomerController)).toBe(true);
    const guards = Reflect.getMetadata('__guards__', RideCustomerController);
    expect(guards).toEqual([expect.any(Function), RideCustomerBearerGuard]);
    expect(typeof RideCustomerController.prototype.create).toBe('function');
    expect(typeof RideCustomerController.prototype.list).toBe('function');
    expect(typeof RideCustomerController.prototype.get).toBe('function');
    expect(typeof RideCustomerController.prototype.cancel).toBe('function');
    expect(typeof RideCustomerController.prototype.respondPoolConsent).toBe('function');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideCustomerController.prototype.respondPoolConsent)).toBe(200);
    expect(typeof RideCustomerController.prototype.createShareLink).toBe('function');
    expect(typeof RideCustomerController.prototype.createPaymentOrder).toBe('function');
    expect(typeof RideCustomerController.prototype.getPaymentStatus).toBe('function');
    expect(typeof RideCustomerController.prototype.getReceipt).toBe('function');
    expect(typeof RideCustomerController.prototype.openDispute).toBe('function');
  });

  it('wires customer Kwiqdo Pass controller with customer bearer guard and pass flag on subscribe (Phase 6.1)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RidePassController)).toBe('portal/pass');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RidePassController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RidePassController)).toBe(true);
    expect(Reflect.getMetadata('__guards__', RidePassController)).toEqual([
      expect.any(Function),
      RideCustomerBearerGuard,
    ]);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RidePassController.prototype.subscribe)).toBe(
      RIDES_FEATURE_FLAGS.pass,
    );
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RidePassController.prototype.subscribe)).toBe(201);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RidePassController.prototype.cancel)).toBe(200);
    expect(typeof RidePassController.prototype.get).toBe('function');
    expect(typeof RidePassController.prototype.receipts).toBe('function');
    expect(typeof RidePassController.prototype.subscribe).toBe('function');
    expect(typeof RidePassController.prototype.cancel).toBe('function');
    expect(RidePassModule).toBeDefined();

    expect(Reflect.getMetadata(PATH_METADATA, RidePassAdminController)).toBe('admin/rides/pass');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RidePassAdminController)).toEqual([
      'rides.settlements.manage',
    ]);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RidePassAdminController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(typeof RidePassAdminController.prototype.config).toBe('function');
  });

  it('wires rider/admin driver penalty + appeal controllers with guards, permission and flag (Phase 6.3)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RidePenaltyRiderController)).toBe('rider/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RidePenaltyRiderController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RidePenaltyRiderController)).toBe(true);
    expect(Reflect.getMetadata('__guards__', RidePenaltyRiderController)).toEqual([
      expect.any(Function),
      RideRiderBearerGuard,
    ]);
    expect(typeof RidePenaltyRiderController.prototype.list).toBe('function');
    expect(typeof RidePenaltyRiderController.prototype.appeal).toBe('function');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RidePenaltyRiderController.prototype.appeal)).toBe(200);

    expect(Reflect.getMetadata(PATH_METADATA, RidePenaltyAdminController)).toBe('admin/rides');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RidePenaltyAdminController)).toEqual([
      'rides.compliance.manage',
    ]);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RidePenaltyAdminController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(typeof RidePenaltyAdminController.prototype.list).toBe('function');
    expect(typeof RidePenaltyAdminController.prototype.resolve).toBe('function');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RidePenaltyAdminController.prototype.resolve)).toBe(200);
    expect(RidePenaltiesModule).toBeDefined();
  });

  it('wires safety customer/rider/admin controllers and safety module (Phase 6.5)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideSafetyCustomerController)).toBe('portal/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideSafetyCustomerController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideSafetyCustomerController)).toBe(true);
    expect(Reflect.getMetadata('__guards__', RideSafetyCustomerController)).toEqual([
      expect.any(Function),
      RideCustomerBearerGuard,
    ]);
    for (const method of [
      'getPreferences',
      'updatePreferences',
      'rate',
      'getChat',
      'sendChat',
      'createCallSession',
      'raiseSos',
    ]) {
      expect(typeof (RideSafetyCustomerController.prototype as any)[method]).toBe('function');
    }
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideSafetyCustomerController.prototype.rate)).toBe(201);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideSafetyCustomerController.prototype.updatePreferences)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideSafetyCustomerController.prototype.raiseSos)).toBe(201);

    expect(Reflect.getMetadata(PATH_METADATA, RideSafetyRiderController)).toBe('rider/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideSafetyRiderController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideSafetyRiderController)).toBe(true);
    expect(Reflect.getMetadata('__guards__', RideSafetyRiderController)).toEqual([
      expect.any(Function),
      RideRiderBearerGuard,
    ]);
    for (const method of [
      'getChat',
      'sendChat',
      'createCallSession',
      'raiseSos',
      'ingestSmoothDriverSignals',
    ]) {
      expect(typeof (RideSafetyRiderController.prototype as any)[method]).toBe('function');
    }
    expect(
      Reflect.getMetadata(HTTP_CODE_METADATA, RideSafetyRiderController.prototype.ingestSmoothDriverSignals),
    ).toBe(201);

    expect(Reflect.getMetadata(PATH_METADATA, RideSosAdminController)).toBe('admin/rides/sos');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RideSosAdminController)).toEqual(['rides.ops.manage']);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideSosAdminController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(typeof RideSosAdminController.prototype.list).toBe('function');
    expect(typeof RideSosAdminController.prototype.update).toBe('function');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideSosAdminController.prototype.update)).toBe(200);
    expect(RideSafetyModule).toBeDefined();
  });

  it('wires rider ride-mode controller to contract path, public + rider bearer guard and rides flag', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideRiderController)).toBe('rider/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideRiderController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideRiderController)).toBe(true);
    const guards = Reflect.getMetadata('__guards__', RideRiderController);
    expect(guards).toEqual([expect.any(Function), RideRiderBearerGuard]);
    expect(typeof RideRiderController.prototype.listOffers).toBe('function');
    expect(typeof RideRiderController.prototype.accept).toBe('function');
    expect(typeof RideRiderController.prototype.decline).toBe('function');
    expect(typeof RideRiderController.prototype.active).toBe('function');
    expect(typeof RideRiderController.prototype.cancel).toBe('function');
    expect(typeof RideRiderController.prototype.arrivedPickup).toBe('function');
    expect(typeof RideRiderController.prototype.pickupVerify).toBe('function');
    expect(typeof RideRiderController.prototype.arrivedDrop).toBe('function');
    expect(typeof RideRiderController.prototype.dropVerify).toBe('function');
    expect(typeof RideRiderController.prototype.arriveStop).toBe('function');
    expect(typeof RideRiderController.prototype.departStop).toBe('function');
    expect(typeof RideRiderController.prototype.requestPool).toBe('function');
    expect(typeof RideRiderController.prototype.cancelPool).toBe('function');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideRiderController.prototype.arriveStop)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideRiderController.prototype.departStop)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideRiderController.prototype.requestPool)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideRiderController.prototype.cancelPool)).toBe(200);
    expect(typeof RideRiderController.prototype.selectPaymentMode).toBe('function');
    expect(typeof RideRiderController.prototype.createPaymentQr).toBe('function');
    expect(typeof RideRiderController.prototype.confirmCashCollected).toBe('function');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideRiderController.prototype.confirmCashCollected)).toBe(200);
    expect(typeof RideRiderController.prototype.financeSummary).toBe('function');
    expect(typeof RideRiderController.prototype.ledger).toBe('function');
    expect(typeof RideRiderController.prototype.getLinkedAccount).toBe('function');
    expect(typeof RideRiderController.prototype.onboardLinkedAccount).toBe('function');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideRiderController.prototype.onboardLinkedAccount)).toBe(201);
  });

  it('wires public tracking controller + stream timing/cursor helpers', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideTrackingController)).toBe('public/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideTrackingController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideTrackingController.prototype.getTracking)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideTrackingController.prototype.pollEvents)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideTrackingController.prototype.stream)).toBe(true);
    expect(parseRideTrackingCursor('5')).toBe(5);
    expect(parseRideTrackingCursor('-2')).toBe(0);
    expect(parseRideTrackingCursor('bad')).toBe(0);
    expect(resolveRideTrackingStreamTiming({})).toEqual({ pollIntervalMs: 1000, heartbeatIntervalMs: 15000 });
    expect(
      resolveRideTrackingStreamTiming({ RIDE_TRACKING_POLL_MS: '10', RIDE_TRACKING_HEARTBEAT_MS: '999999' }),
    ).toEqual({ pollIntervalMs: 250, heartbeatIntervalMs: 60000 });
  });

  it('wires admin ops reassign controller with rides.ops.manage permission + rides flag', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideAdminOpsController)).toBe('admin/rides');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RideAdminOpsController)).toEqual(['rides.ops.manage']);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideAdminOpsController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(typeof RideAdminOpsController.prototype.reassign).toBe('function');
    expect(typeof RideAdminOpsController.prototype.live).toBe('function');
    expect(typeof RideAdminOpsController.prototype.detail).toBe('function');
    expect(typeof RideAdminOpsController.prototype.cancel).toBe('function');
  });

  it('ticker delegates to dispatch.tick and catches errors without throwing', async () => {
    const dispatch: any = { tick: jest.fn(async () => ({ ok: true })) };
    const ticker = new RideLifecycleTickerService(dispatch);
    await ticker.runTick();
    expect(dispatch.tick).toHaveBeenCalledTimes(1);
    ticker.onModuleDestroy();

    const failing: any = { tick: jest.fn(async () => { throw new Error('boom'); }) };
    const ticker2 = new RideLifecycleTickerService(failing);
    await expect(ticker2.runTick()).resolves.toBeUndefined();
    expect(failing.tick).toHaveBeenCalledTimes(1);
    ticker2.onModuleDestroy();
  });

  it('registers the lifecycle module', () => {
    expect(RideLifecycleModule).toBeDefined();
  });

  it('wires admin rider compliance controller with rides.compliance.manage + rides flag (Phase 3.4)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideComplianceAdminController)).toBe('admin/rides/riders');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RideComplianceAdminController)).toEqual(['rides.compliance.manage']);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideComplianceAdminController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(typeof RideComplianceAdminController.prototype.getCompliance).toBe('function');
    expect(typeof RideComplianceAdminController.prototype.updateCompliance).toBe('function');
    expect(RideComplianceModule).toBeDefined();
  });

  it('wires admin disputes controller with rides.disputes.manage + rides flag (Phase 3.5)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideDisputesAdminController)).toBe('admin/rides/disputes');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RideDisputesAdminController)).toEqual(['rides.disputes.manage']);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideDisputesAdminController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(typeof RideDisputesAdminController.prototype.list).toBe('function');
    expect(typeof RideDisputesAdminController.prototype.resolve).toBe('function');
    expect(RideDisputesModule).toBeDefined();
  });

  it('wires public rides webhook controller at root path, public, fast 202 ack (Phase 4.3)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideWebhookController)).toBe('webhook/rides');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideWebhookController.prototype.payment)).toBe(true);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideWebhookController.prototype.payment)).toBe(202);
    expect(typeof RideWebhookController.prototype.payment).toBe('function');
    expect(RideWebhooksModule).toBeDefined();
  });

  it('wires admin ledger adjustment controller with rides.compliance.manage + rides flag (Phase 3.6)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideLedgerAdminController)).toBe('admin/rides/riders');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RideLedgerAdminController)).toEqual(['rides.compliance.manage']);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideLedgerAdminController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(typeof RideLedgerAdminController.prototype.adjust).toBe('function');
  });

  it('wires webhook settlement endpoint at root, public, 200 ack (Phase 5.3)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideWebhookController)).toBe('webhook/rides');
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideWebhookController.prototype.settlement)).toBe(true);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RideWebhookController.prototype.settlement)).toBe(200);
    expect(typeof RideWebhookController.prototype.settlement).toBe('function');
  });

  it('wires admin settlement controller with rides.settlements.manage + rides flag (Phase 5.3)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideSettlementAdminController)).toBe(
      'admin/rides/settlements',
    );
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RideSettlementAdminController)).toEqual([
      'rides.settlements.manage',
    ]);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideSettlementAdminController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(typeof RideSettlementAdminController.prototype.list).toBe('function');
    expect(typeof RideSettlementAdminController.prototype.exceptions).toBe('function');
    expect(typeof RideSettlementAdminController.prototype.reconcile).toBe('function');
    expect(
      Reflect.getMetadata(HTTP_CODE_METADATA, RideSettlementAdminController.prototype.reconcile),
    ).toBe(200);
    expect(typeof RideSettlementAdminController.prototype.importProviderReport).toBe('function');
    expect(typeof RideSettlementAdminController.prototype.importBankCredits).toBe('function');
    expect(typeof RideSettlementAdminController.prototype.dailyReport).toBe('function');
    expect(typeof RideSettlementAdminController.prototype.dailyExceptions).toBe('function');
    expect(typeof RideSettlementAdminController.prototype.dailyCsv).toBe('function');
    expect(typeof RideSettlementAdminController.prototype.launchGatesList).toBe('function');
    expect(typeof RideSettlementAdminController.prototype.listManualPayoutBatches).toBe('function');
    expect(typeof RideSettlementAdminController.prototype.createManualPayoutBatch).toBe('function');
    expect(
      Reflect.getMetadata(HTTP_CODE_METADATA, RideSettlementAdminController.prototype.createManualPayoutBatch),
    ).toBe(201);
    expect(
      Reflect.getMetadata(HTTP_CODE_METADATA, RideSettlementAdminController.prototype.importProviderReport),
    ).toBe(200);
    expect(
      Reflect.getMetadata(HTTP_CODE_METADATA, RideSettlementAdminController.prototype.importBankCredits),
    ).toBe(200);
  });

  it('wires admin linked-account status controller with rides.compliance.manage + rides flag (Phase 5.1)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideLinkedAccountAdminController)).toBe('admin/rides/riders');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RideLinkedAccountAdminController)).toEqual([
      'rides.compliance.manage',
    ]);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideLinkedAccountAdminController)).toBe(
      RIDES_FEATURE_FLAGS.ridesEnabled,
    );
    expect(typeof RideLinkedAccountAdminController.prototype.getLinkedAccount).toBe('function');
  });
});
