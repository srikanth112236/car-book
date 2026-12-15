import {
  TelematicsAdapterService,
  encodeMqttConnect,
  encodeMqttPublish,
  encodeMqttSubscribe,
  normalizeCertFingerprint,
  normalizeTelematicsPayload,
  parseMqttBuffer,
} from './telematics-adapter.service';
import { encryptValue } from '../common/security/field-encryption';

function adapter(devices: any[] = []) {
  const model: any = {
    findOne: jest.fn(() => ({
      lean: async () => devices[0] || null,
    })),
  };
  return { model, svc: new TelematicsAdapterService(model) };
}

describe('telematics payload normalisation', () => {
  it('normalises flat OEM, nested GPS, batch and Unix-second payloads', () => {
    const flat = normalizeTelematicsPayload({
      deviceId: 'dev1',
      token: 'should-not-be-kept',
      ts: 1_760_000_000,
      lat: '12.9716',
      lng: '77.5946',
      speed: 42,
      acc: 1,
      odo: 1200,
      fuel_level_pct: 55,
    })[0];
    expect(flat).toMatchObject({
      lat: 12.9716,
      lng: 77.5946,
      speedKph: 42,
      odometer: 1200,
      fuelLevelPct: 55,
      ignition: true,
    });
    expect(flat.at.getUTCFullYear()).toBe(2025);
    expect(JSON.stringify(flat.raw)).not.toContain('should-not-be-kept');

    const nested = normalizeTelematicsPayload({
      data: { positions: [{ gps: { latitude: 28.61, longitude: 77.2 }, speed_kph: 10 }] },
    });
    expect(nested).toHaveLength(1);
    expect(nested[0]).toMatchObject({ lat: 28.61, lng: 77.2, speedKph: 10 });
  });

  it('rejects invalid coordinates and empty payloads', () => {
    expect(() => normalizeTelematicsPayload({ lat: 200, lng: 10 })).toThrow('Invalid latitude');
    expect(() => normalizeTelematicsPayload({ positions: [] })).toThrow('no positions');
    expect(() => normalizeTelematicsPayload('bad')).toThrow('must be an object');
  });
});

describe('telematics MQTT codec', () => {
  it('encodes CONNECT and SUBSCRIBE headers and payloads', () => {
    const connect = encodeMqttConnect({
      clientId: 'wh-test',
      username: 'user',
      password: 'pass',
      keepaliveSeconds: 30,
    });
    expect(connect[0]).toBe(0x10);
    expect(connect.includes(Buffer.from('MQTT'))).toBe(true);
    expect(connect.includes(Buffer.from('wh-test'))).toBe(true);
    const subscribe = encodeMqttSubscribe(1, 'telematics/+/telemetry');
    expect(subscribe[0]).toBe(0x82);
    expect(subscribe.includes(Buffer.from('telematics/+/telemetry'))).toBe(true);
  });

  it('round-trips PUBLISH packets and preserves partial buffer remainder', () => {
    const firstPacket = encodeMqttPublish('telematics/dev1/telemetry', { deviceId: 'dev1', lat: 1 });
    const secondPacket = encodeMqttPublish('telematics/dev1/cmd', 'ok');
    const combined = Buffer.concat([firstPacket, secondPacket.subarray(0, 5)]);
    const first = parseMqttBuffer(combined);
    expect(first.packets).toHaveLength(1);
    expect(first.packets[0]).toMatchObject({ type: 3, topic: 'telematics/dev1/telemetry' });
    expect(JSON.parse(String(first.packets[0].payload))).toMatchObject({ deviceId: 'dev1', lat: 1 });
    expect(first.rest.length).toBe(5);
    const second = parseMqttBuffer(Buffer.concat([first.rest, secondPacket.subarray(5)]));
    expect(second.packets[0]).toMatchObject({ type: 3, topic: 'telematics/dev1/cmd' });
    expect(String(second.packets[0].payload)).toBe('ok');
  });

  it('normalises certificate fingerprints', () => {
    expect(
      normalizeCertFingerprint(
        'SHA256:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
      ),
    ).toBe('aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899');
    expect(() => normalizeCertFingerprint('not-a-fingerprint')).toThrow('SHA-256');
    expect(normalizeCertFingerprint('')).toBeUndefined();
  });
});

describe('telematics command dispatch guards', () => {
  it('refuses to sign without an encrypted device secret', async () => {
    const { svc } = adapter();
    await expect(
      svc.dispatchCommand({ deviceId: 'd1', protocol: 'webhook' }, { _id: 'c1', companyId: 'co', vehicleId: 'v1', command: 'immobilize' }),
    ).resolves.toMatchObject({ sent: false, error: expect.stringContaining('signing secret') });
  });

  it('rejects unsupported OBD, unconfigured MQTT and non-HTTPS command URLs', async () => {
    const { svc } = adapter();
    const device = {
      deviceId: 'd1',
      protocol: 'obd',
      secretEnc: encryptValue('secret'),
      metadata: {},
    };
    const base = { _id: 'c1', companyId: 'comp1', vehicleId: 'v1', command: 'immobilize' };
    await expect(svc.dispatchCommand(device, base)).resolves.toMatchObject({
      sent: false,
      error: expect.stringContaining('OBD'),
    });
    await expect(
      svc.dispatchCommand({ ...device, protocol: 'mqtt' }, base),
    ).resolves.toMatchObject({ sent: false, error: expect.stringContaining('MQTT') });
    await expect(
      svc.dispatchCommand(
        { ...device, protocol: 'webhook', metadata: { commandUrl: 'http://insecure.example.com' } },
        base,
      ),
    ).resolves.toMatchObject({ sent: false, error: expect.stringContaining('HTTPS') });
    await expect(
      svc.dispatchCommand({ ...device, protocol: 'webhook', metadata: {} }, base),
    ).resolves.toMatchObject({ sent: false, error: expect.stringContaining('not configured') });
  });

  it('requires OEM mTLS client certificate files before dispatching', async () => {
    const original = { ...process.env };
    delete process.env.TELEMATICS_MTLS_CERT_FILE;
    delete process.env.TELEMATICS_MTLS_KEY_FILE;
    delete process.env.TELEMATICS_MTLS_CA_FILE;
    try {
      const { svc } = adapter();
      const result = await svc.dispatchCommand(
        {
          deviceId: 'd1',
          protocol: 'oem_tls',
          secretEnc: encryptValue('secret'),
          metadata: { commandUrl: 'https://oem.example.com/commands' },
        },
        { _id: 'c1', companyId: 'comp1', vehicleId: 'v1', command: 'restore' },
      );
      expect(result.sent).toBe(false);
      expect(result.error).toContain('mTLS');
    } finally {
      process.env = original;
    }
  });

  it('reports adapter readiness without exposing secrets', () => {
    const { svc } = adapter();
    const status: any = svc.status();
    expect(status.inboundTls.requiresClientCertificate).toBe(true);
    expect(status.mqtt).toBeTruthy();
    expect(JSON.stringify(status)).not.toContain('password');
  });
});
