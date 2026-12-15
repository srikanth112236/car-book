import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Telematics adapters and remote engine control', () => {
  test('device secrets stay masked, OEM telemetry normalises, and immobilizer commands require confirmation and safety checks', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-telemetry');
    const registrationNumber = `TS09${token.slice(-6).toUpperCase()}`;
    const car = await apiPost(request, tenant.token, '/vehicles', {
      registrationNumber,
      assetClass: 'bus',
      attrs: {
        seats: 32,
        seatLayout: '2x2',
        ac: true,
        permitType: 'contract',
        gps: true,
        speedGovernor: true,
        conductorRequired: true,
      },
      compliance: {},
    });
    expect([200, 201], JSON.stringify(car.body).slice(0, 300)).toContain(car.status);
    const vehicleId = String(car.body?._id || car.body?.data?._id);
    const deviceId = `${token}-device`;
    const created = await apiPost(request, tenant.token, '/telematics/devices', {
      vehicleId,
      deviceId,
      protocol: 'mqtt',
      provider: 'e2e-oem',
      tlsFingerprint: `SHA256:${'AA'.repeat(32)}`,
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(201);
    const secret = String(created.body.secret || '');
    expect(secret.length).toBeGreaterThan(10);
    expect(created.body.secretHash).toBeUndefined();
    expect(created.body.secretEnc).toBeUndefined();
    const deviceRowId = String(created.body._id);

    const rotated = await apiPatch(request, tenant.token, `/telematics/devices/${deviceRowId}`, {
      rotateSecret: true,
    });
    expect(rotated.status).toBe(200);
    const newSecret = String(rotated.body.secret || '');
    expect(newSecret.length).toBeGreaterThan(10);
    expect(newSecret).not.toBe(secret);
    expect(rotated.body.secretEnc).toBeUndefined();

    const devices = await apiGet(request, tenant.token, '/telematics/devices');
    const listed = (devices.body?.data ?? devices.body ?? []).find(
      (row: any) => String(row._id) === deviceRowId,
    );
    expect(listed).toBeTruthy();
    expect(listed.secretHash).toBeUndefined();
    expect(listed.secretEnc).toBeUndefined();

    const badIngest = await apiPost(request, undefined, '/telematics/device-ingest', {
      deviceId,
      token: 'wrong-token',
      gps: { lat: 12.9716, lng: 77.5946 },
    });
    expect(badIngest.status).toBe(403);

    const ingest = await apiPost(request, undefined, '/telematics/device-ingest', {
      deviceId,
      token: newSecret,
      ts: Math.floor(Date.now() / 1000),
      gps: { lat: 12.9716, lng: 77.5946 },
      speed: 60,
      acc: true,
      odo: 500,
      fuel: 50,
    });
    expect(ingest.status, JSON.stringify(ingest.body).slice(0, 300)).toBe(201);
    expect(ingest.body.lat).toBe(12.9716);

    const movingBlocked = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/immobilizer`, {
      command: 'immobilize',
      reason: 'E2E safety interlock check',
      confirm: 'IMMOBILIZE',
    });
    expect(movingBlocked.status).toBe(400);
    expect(String(movingBlocked.body?.message || '')).toContain('moving');

    const parked = await apiPost(request, undefined, '/telematics/device-ingest', {
      deviceId,
      token: newSecret,
      gps: { lat: 12.9717, lng: 77.5947 },
      speed: 0,
      ignition: false,
    });
    expect(parked.status).toBe(201);

    const wrongConfirm = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/immobilizer`, {
      command: 'immobilize',
      reason: 'E2E missing confirmation',
      confirm: 'YES',
    });
    expect(wrongConfirm.status).toBe(400);

    const shortReason = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/immobilizer`, {
      command: 'immobilize',
      reason: 'x',
      confirm: 'IMMOBILIZE',
    });
    expect(shortReason.status).toBe(400);

    const command = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/immobilizer`, {
      command: 'immobilize',
      reason: 'E2E parked vehicle control',
      confirm: 'IMMOBILIZE',
    });
    expect(command.status, JSON.stringify(command.body).slice(0, 300)).toBe(201);
    expect(command.body.command.status).toBe('failed');
    expect(command.body.delivered).toBe(false);
    const commandId = String(command.body.command._id);

    const badAck = await apiPost(request, undefined, '/telematics/command-ack', {
      commandId,
      deviceId,
      token: 'wrong-token',
      status: 'acknowledged',
    });
    expect(badAck.status).toBe(403);

    const failedAck = await apiPost(request, undefined, '/telematics/command-ack', {
      commandId,
      deviceId,
      token: newSecret,
      status: 'acknowledged',
    });
    expect([201, 400]).toContain(failedAck.status);
    if (failedAck.status === 201) {
      expect(failedAck.body.status).toBe('acknowledged');
    } else {
      expect(failedAck.status).toBe(400);
      expect(String(failedAck.body?.message || '')).toContain('already failed');
    }

    const restore = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/immobilizer`, {
      command: 'restore',
      reason: 'E2E allow engine again',
      confirm: 'RESTORE',
    });
    expect(restore.status).toBe(201);
    expect(['sent', 'failed']).toContain(restore.body.command.status);

    const commands = await apiGet(request, tenant.token, `/telematics/commands?vehicleId=${vehicleId}`);
    expect(commands.status).toBe(200);
    const rows = Array.isArray(commands.body) ? commands.body : commands.body?.data ?? [];
    expect(rows.some((row: any) => String(row._id) === commandId)).toBe(true);

    const status = await apiGet(request, tenant.token, '/telematics/status');
    expect(status.status).toBe(200);
    expect(status.body.adapters).toBeTruthy();
    expect(JSON.stringify(status.body)).not.toMatch(/secret|password/i);

    const removed = await apiDelete(request, tenant.token, `/telematics/devices/${deviceRowId}`);
    expect(removed.status).toBe(200);
    await apiDelete(request, tenant.token, `/vehicles/${vehicleId}`).catch(() => undefined);
  });
});
