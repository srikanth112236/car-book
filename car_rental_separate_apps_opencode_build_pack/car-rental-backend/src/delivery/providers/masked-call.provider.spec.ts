import { ServiceUnavailableException } from '@nestjs/common';
import { DEV_MASKED_CALL_NUMBER } from '../rider-flow/rider-communication.rules';
import { checkDeliveryProviderEnv, createDeliveryProviders } from './delivery-provider-config';
import {
  MASKED_CALL_PROVIDER_API_CODE,
  NoneMaskedCallProvider,
  StubMaskedCallProvider,
  UnavailableMaskedCallProvider,
  resolveMaskedCallProvider,
  type CreateMaskedCallSessionInput,
  type MaskedCallProvider,
} from './masked-call.provider';

const NOW = new Date('2026-12-21T10:00:00.000Z');
const INPUT: CreateMaskedCallSessionInput = {
  companyId: 'comp_a',
  jobId: 'job_1',
  riderId: 'rider_a',
  purpose: 'pickup',
  ttlSec: 900,
  now: NOW,
  callSessionId: 'call_1',
};

async function expectProviderUnavailable(
  provider: MaskedCallProvider,
  reason: string,
  expected: Record<string, unknown> = {},
): Promise<void> {
  try {
    await provider.createSession(INPUT);
    throw new Error('expected masked call provider to reject');
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    const exception = error as ServiceUnavailableException;
    expect(exception.getStatus()).toBe(503);
    expect(exception.getResponse()).toMatchObject({
      code: MASKED_CALL_PROVIDER_API_CODE,
      provider: 'masked-call',
      reason,
      ...expected,
    });
  }
}

describe('masked-call provider boundary (Four-gaps Phase 4)', () => {
  it('defaults to none in every environment and fails closed 503 without persistence data', async () => {
    for (const nodeEnv of ['test', 'development', 'production']) {
      const provider = resolveMaskedCallProvider({ NODE_ENV: nodeEnv });
      expect(provider).toBeInstanceOf(NoneMaskedCallProvider);
      expect(provider).toMatchObject({
        name: 'none-masked-call',
        selection: 'none',
        mode: 'unavailable',
        ready: false,
        live: false,
        devMode: false,
        reason: 'MASKED_CALL_PROVIDER_DISABLED',
      });
      await expectProviderUnavailable(provider, 'MASKED_CALL_PROVIDER_DISABLED', {
        selected: 'none',
        missingEnv: ['DELIVERY_MASKED_CALL_PROVIDER'],
      });
    }
  });

  it('allows only the explicit stub outside production and returns a labelled non-dialable placeholder', async () => {
    const provider = resolveMaskedCallProvider({
      NODE_ENV: 'test',
      DELIVERY_MASKED_CALL_PROVIDER: 'stub',
    });
    expect(provider).toBeInstanceOf(StubMaskedCallProvider);
    expect(provider).toMatchObject({
      name: 'stub-masked-call',
      selection: 'stub',
      mode: 'dev',
      ready: true,
      live: false,
      devMode: true,
    });
    const session = await provider.createSession(INPUT);
    expect(session).toEqual({
      maskedNumber: DEV_MASKED_CALL_NUMBER,
      provider: 'stub-masked-call',
      devMode: true,
    });
    // Provider input carries internal ids only; raw phone numbers are never read/passed.
    expect(JSON.stringify(INPUT)).not.toMatch(/phone/i);
    expect(JSON.stringify(session)).toContain(DEV_MASKED_CALL_NUMBER);
  });

  it('rejects stub selection in production with fail-closed 503', async () => {
    const provider = resolveMaskedCallProvider({
      NODE_ENV: 'production',
      DELIVERY_MASKED_CALL_PROVIDER: 'stub',
    });
    expect(provider).toBeInstanceOf(UnavailableMaskedCallProvider);
    expect(provider).toMatchObject({
      selection: 'stub',
      mode: 'unavailable',
      ready: false,
      reason: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
    });
    await expectProviderUnavailable(provider, 'DEV_ADAPTER_DISABLED_IN_PRODUCTION', {
      selected: 'stub',
      missingEnv: ['DELIVERY_MASKED_CALL_PROVIDER'],
    });
  });

  it('fails closed for the future carrier selection and never treats static relay numbers as live bridging', async () => {
    for (const nodeEnv of ['test', 'production']) {
      const carrier = resolveMaskedCallProvider({
        NODE_ENV: nodeEnv,
        DELIVERY_MASKED_CALL_PROVIDER: 'carrier',
        DELIVERY_MASKED_CALL_RELAY_NUMBERS: '+918040001111,+918040002222',
      });
      expect(carrier).toBeInstanceOf(UnavailableMaskedCallProvider);
      expect(carrier).toMatchObject({
        selection: 'carrier',
        mode: 'unavailable',
        live: false,
        devMode: false,
        ready: false,
        reason: 'LIVE_ADAPTER_NOT_IMPLEMENTED',
      });
      await expectProviderUnavailable(carrier, 'LIVE_ADAPTER_NOT_IMPLEMENTED', {
        selected: 'carrier',
      });
    }

    const relayOnly = resolveMaskedCallProvider({
      NODE_ENV: 'production',
      DELIVERY_MASKED_CALL_RELAY_NUMBERS: '+918040001111,+918040002222',
      DELIVERY_MASKED_CALL_RELAY_NUMBER: '+918040003333',
    });
    expect(relayOnly).toBeInstanceOf(NoneMaskedCallProvider);
    await expectProviderUnavailable(relayOnly, 'MASKED_CALL_PROVIDER_DISABLED', {
      selected: 'none',
    });
  });

  it('fails closed for unsupported provider selections', async () => {
    const provider = resolveMaskedCallProvider({
      NODE_ENV: 'test',
      DELIVERY_MASKED_CALL_PROVIDER: 'mystery-carrier',
    });
    expect(provider).toBeInstanceOf(UnavailableMaskedCallProvider);
    expect(provider).toMatchObject({ selection: 'mystery-carrier', ready: false });
    await expectProviderUnavailable(provider, 'UNSUPPORTED_PROVIDER:mystery-carrier', {
      selected: 'mystery-carrier',
    });
  });

  it('surfaces masked_call provider status in the central provider bundle/env checklist', async () => {
    const devStub = createDeliveryProviders({
      NODE_ENV: 'test',
      DELIVERY_MASKED_CALL_PROVIDER: 'stub',
    });
    expect(devStub.maskedCall).toBeInstanceOf(StubMaskedCallProvider);
    expect(devStub.statuses.find((status) => status.key === 'masked_call')).toMatchObject({
      envVar: 'DELIVERY_MASKED_CALL_PROVIDER',
      selected: 'stub',
      providerName: 'stub-masked-call',
      mode: 'dev',
      ready: true,
      live: false,
      devMode: true,
      missingEnv: [],
    });

    const devDefault = createDeliveryProviders({ NODE_ENV: 'test' });
    expect(devDefault.maskedCall).toBeInstanceOf(NoneMaskedCallProvider);
    expect(devDefault.statuses.find((status) => status.key === 'masked_call')).toMatchObject({
      selected: 'none',
      mode: 'unavailable',
      ready: false,
      reason: 'MASKED_CALL_PROVIDER_DISABLED',
    });

    const prodDefault = createDeliveryProviders({ NODE_ENV: 'production' });
    expect(prodDefault.statuses.find((status) => status.key === 'masked_call')).toMatchObject({
      selected: 'none',
      ready: false,
      mode: 'unavailable',
    });
    const checklist = checkDeliveryProviderEnv({
      NODE_ENV: 'production',
      DELIVERY_MASKED_CALL_PROVIDER: 'stub',
    });
    expect(checklist.ok).toBe(false);
    expect(
      checklist.problems.some(
        (problem) =>
          problem.includes('masked_call') && problem.includes('DEV_ADAPTER_DISABLED_IN_PRODUCTION'),
      ),
    ).toBe(true);
  });
});
