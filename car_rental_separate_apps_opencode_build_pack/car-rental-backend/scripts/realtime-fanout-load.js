#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Realtime fan-out load harness (in-process, no Mongo/network).
 *
 * Exercises the compiled DeliveryRealtimeGateway with fake sockets:
 * N sockets across J job rooms (admin principals), then publishes one
 * sequenced tracking:updated event per job and verifies exact room isolation
 * (each socket receives only its own job's event, exactly once).
 *
 * This measures gateway fan-out/room-index behavior only — it is NOT a
 * production load test (no real Socket.IO transport, Redis, LB or DB).
 *
 * Usage (after `npm run build`):
 *   node scripts/realtime-fanout-load.js [--sockets=2000] [--jobs=200]
 * Evidence JSON: backups/realtime-fanout-<timestamp>.json
 * Exit: 0 pass, 1 isolation/timing failure.
 */
require('reflect-metadata');

const fs = require('fs');
const path = require('path');
const { JwtService } = require('@nestjs/jwt');

const ROOT = path.resolve(__dirname, '..');
const {
  DeliveryRealtimeGateway,
} = require(path.join(ROOT, 'dist', 'delivery', 'realtime', 'delivery-realtime.gateway.js'));
const {
  DeliveryRealtimeAuthService,
} = require(path.join(ROOT, 'dist', 'delivery', 'realtime', 'delivery-realtime-auth.service.js'));
const {
  DeliveryRealtimeSequenceService,
} = require(path.join(ROOT, 'dist', 'delivery', 'realtime', 'delivery-realtime-sequence.service.js'));
const {
  DeliveryRealtimePubSubService,
} = require(path.join(ROOT, 'dist', 'delivery', 'realtime', 'delivery-realtime-pubsub.service.js'));
const {
  DeliveryRealtimeBufferService,
} = require(path.join(ROOT, 'dist', 'delivery', 'realtime', 'delivery-realtime-buffer.service.js'));
const {
  DeliveryPresenceService,
} = require(path.join(ROOT, 'dist', 'delivery', 'realtime', 'delivery-presence.service.js'));

function arg(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((entry) => entry.startsWith(prefix));
  const parsed = found ? Number.parseInt(found.slice(prefix.length), 10) : fallback;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const totalSockets = Math.min(20_000, arg('sockets', 2_000));
const totalJobs = Math.min(2_000, arg('jobs', 200));
const perJob = Math.max(1, Math.floor(totalSockets / totalJobs));
const jwtSecret = process.env.JWT_ACCESS_SECRET || 'wheelhouse-dev-secret-change-me';

class FakeSocket {
  constructor(id, token) {
    this.id = id;
    this.handshake = { auth: { token }, headers: {} };
    this.data = {};
    this.rooms = new Set();
    this.connected = true;
    this.emitted = [];
  }
  emit(event, payload) {
    this.emitted.push({ event, payload });
  }
  on() {}
  async join(room) {
    this.rooms.add(room);
  }
  async leave(room) {
    this.rooms.delete(room);
  }
  disconnect() {
    this.connected = false;
  }
  events(name) {
    return this.emitted.filter((entry) => entry.event === name).map((entry) => entry.payload);
  }
}

function makeModel(rows) {
  return {
    findOne: (filter) => ({
      lean: async () =>
        rows.find((row) =>
          Object.entries(filter ?? {}).every(([key, value]) => String(row[key] ?? '') === String(value)),
        ) ?? null,
    }),
  };
}

(async () => {
  const startedAt = new Date().toISOString();
  const wallStart = Date.now();
  const jwt = new JwtService();
  const token = jwt.sign(
    { sub: 'admin_load', role: 'TENANT_ADMIN', companyId: 'comp_load', permissions: ['*'] },
    { secret: jwtSecret },
  );
  const jobs = Array.from({ length: totalJobs }, (_, index) => ({
    jobId: `job_load_${index}`,
    jobNumber: `DEL-LOAD-${index}`,
    companyId: 'comp_load',
    status: 'en_route_pickup',
    assignment: { assignmentId: `asg_load_${index}`, riderId: 'rider_load' },
    customerId: 'cust_load',
  }));
  const config = { get: (key) => (key === 'app.jwtAccessSecret' ? jwtSecret : undefined) };
  const auth = new DeliveryRealtimeAuthService(jwt, config);
  const sequences = new DeliveryRealtimeSequenceService(undefined);
  const pubsub = new DeliveryRealtimePubSubService(undefined);
  const buffer = new DeliveryRealtimeBufferService(undefined);
  const presence = new DeliveryPresenceService();
  const gateway = new DeliveryRealtimeGateway(
    auth,
    sequences,
    pubsub,
    presence,
    buffer,
    makeModel(jobs),
    makeModel([]),
    makeModel([]),
  );
  await gateway.onModuleInit();

  const sockets = [];
  const connectStart = Date.now();
  for (let jobIndex = 0; jobIndex < totalJobs; jobIndex += 1) {
    for (let member = 0; member < perJob; member += 1) {
      const socket = new FakeSocket(`s_load_${jobIndex}_${member}`, token);
      sockets.push(socket);
      await gateway.handleConnection(socket);
      await gateway.handleJobSubscribe(socket, { jobId: `job_load_${jobIndex}` });
    }
  }
  const connectMs = Date.now() - connectStart;

  const publishStart = Date.now();
  for (let jobIndex = 0; jobIndex < totalJobs; jobIndex += 1) {
    await gateway.publishToJob(`job_load_${jobIndex}`, 'tracking:updated', {
      jobId: `job_load_${jobIndex}`,
      status: 'en_route_pickup',
      tracking: {
        status: 'en_route_pickup',
        rider: { name: 'Load Rider', vehicleClass: '2W', phoneMasked: '98******10' },
      },
    });
  }
  const publishMs = Date.now() - publishStart;

  let isolationFailures = 0;
  let deliveredEvents = 0;
  for (let jobIndex = 0; jobIndex < totalJobs; jobIndex += 1) {
    for (let member = 0; member < perJob; member += 1) {
      const events = sockets[jobIndex * perJob + member].events('tracking:updated');
      deliveredEvents += events.length;
      if (events.length !== 1 || events[0]?.data?.jobId !== `job_load_${jobIndex}`) {
        isolationFailures += 1;
      }
    }
  }

  const report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    mode: 'in-process-gateway-fake-sockets',
    sockets: sockets.length,
    jobs: totalJobs,
    socketsPerJob: perJob,
    connectMs,
    publishMs,
    publishEventsPerSecond: publishMs > 0 ? Math.round((totalJobs / publishMs) * 1000) : null,
    deliveredEvents,
    expectedEvents: sockets.length,
    isolationFailures,
    roomIndexRooms: gateway.getRoomIndexSize(),
    sampleRoomMembers: gateway.getRoomMemberCount('job:job_load_0'),
    passed: isolationFailures === 0 && deliveredEvents === sockets.length,
    wallMs: Date.now() - wallStart,
  };

  const evidenceDir = path.join(ROOT, 'backups');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const evidencePath = path.join(evidenceDir, `realtime-fanout-${stamp}.json`);
  fs.writeFileSync(evidencePath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log(`Evidence: ${evidencePath}`);

  await gateway.onModuleDestroy().catch(() => undefined);
  await pubsub.onModuleDestroy().catch(() => undefined);
  process.exit(report.passed ? 0 : 1);
})().catch(async (error) => {
  console.error(error);
  process.exit(1);
});
