#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides realtime connection/fan-out load harness (Phase 8.3).
 *
 * In-process only (no Mongo/network/Redis required): creates N gateway pods,
 * connects fake sockets across ride and zone subscriptions, publishes sequenced
 * ride events through the shared Pub/Sub adapter (in-memory bus fallback),
 * verifies per-room/per-tenant fan-out exactly once, and checks reconnect
 * resume from a cursor on another pod via persisted ride.events.
 *
 * This measures gateway room-index + Pub/Sub fan-out behavior at connection
 * scale; it is NOT a substitute for a real Socket.IO/Redis Cluster soak test
 * with network transport and database.
 *
 * Usage (after `npm run build`):
 *   node scripts/rides-realtime-load.js [--sockets=2000] [--rides=200] [--pods=3]
 *     [--zones=10] [--zone-sockets=30] [--resume-sockets=50]
 * Evidence JSON: backups/rides-realtime-load-<timestamp>.json
 * Exit: 0 pass, 1 isolation/resume failure.
 */
require('reflect-metadata');

const fs = require('fs');
const path = require('path');

process.env.RIDES_ENABLED = process.env.RIDES_ENABLED || 'true';
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.RIDES_REALTIME_PUBSUB_ENABLED =
  process.env.RIDES_REALTIME_PUBSUB_ENABLED || 'true';

const ROOT = path.resolve(__dirname, '..');
const { RidesRealtimeGateway } = require(
  path.join(ROOT, 'dist', 'rides', 'realtime', 'rides-realtime.gateway.js'),
);
const { RidesRealtimePubSubService } = require(
  path.join(ROOT, 'dist', 'rides', 'realtime', 'rides-realtime-pubsub.service.js'),
);

function arg(name, fallback, min = 1, max = 100_000) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((entry) => entry.startsWith(prefix));
  const parsed = found ? Number.parseInt(found.slice(prefix.length), 10) : fallback;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const totalSockets = arg('sockets', 2_000, 1, 20_000);
const requestedRides = arg('rides', 200, 1, 2_000);
const totalRides = Math.min(requestedRides, totalSockets);
const totalPods = arg('pods', 3, 1, 10);
const totalZones = Math.max(1, Math.min(arg('zones', 10, 1, 500), totalRides));
const totalZoneSockets = arg('zone-sockets', 30, 0, 5_000);
const resumeSockets = Math.min(arg('resume-sockets', 50, 0, 5_000), totalSockets);
const COMPANY_ID = 'comp_load';
const CITY = 'Hyderabad';

const CUSTOMER_PRINCIPAL = {
  role: 'customer',
  companyId: COMPANY_ID,
  customerId: 'cust_load',
  userId: 'user_cust_load',
};
const ADMIN_PRINCIPAL = {
  role: 'admin',
  companyId: COMPANY_ID,
  userId: 'admin_load',
  permissions: ['*'],
};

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
    findOne(filter) {
      return {
        lean: async () =>
          rows.find((row) =>
            Object.entries(filter ?? {}).every(
              ([key, value]) => String(row[key] ?? '') === String(value),
            ),
          ) ?? null,
      };
    },
  };
}

function makeAuth() {
  return {
    authenticate: async (token) =>
      String(token) === 'admin' ? ADMIN_PRINCIPAL : CUSTOMER_PRINCIPAL,
  };
}

async function main() {
  const startedAt = new Date().toISOString();
  const wallStart = Date.now();
  const rows = Array.from({ length: totalRides }, (_, index) => ({
    rideId: `rd_load_${index}`,
    companyId: COMPANY_ID,
    customerId: 'cust_load',
    zoneId: `zone_${index % totalZones}`,
    status: 'in_progress',
    assignment: { riderId: 'rider_load', isActive: true },
    eventSequence: 1,
    events: [
      {
        seq: 1,
        rideId: `rd_load_${index}`,
        type: 'ride.created',
        data: { status: 'searching_driver' },
        sentAt: startedAt,
      },
    ],
  }));

  const pods = Array.from({ length: totalPods }, () => {
    const pubsub = new RidesRealtimePubSubService(undefined);
    const gateway = new RidesRealtimeGateway(
      makeAuth(),
      makeModel(rows),
      makeModel([]),
      { pollIntervalMs: 60_000 },
      pubsub,
    );
    return { gateway, pubsub };
  });
  const publisher = new RidesRealtimePubSubService(undefined);

  const rideSockets = [];
  const zoneSockets = [];

  let connectMs = 0;
  let subscribeMs = 0;
  for (let i = 0; i < totalSockets; i += 1) {
    const podIndex = i % totalPods;
    const rideIndex = i % totalRides;
    const socket = new FakeSocket(`sock_ride_${i}`, 'customer');
    const pod = pods[podIndex];
    const connectStart = Date.now();
    await pod.gateway.handleConnection(socket);
    connectMs += Date.now() - connectStart;
    const subscribeStart = Date.now();
    const ack = await pod.gateway.handleRideSubscribe(socket, {
      rideId: `rd_load_${rideIndex}`,
      lastSeq: 1,
      resume: true,
    });
    subscribeMs += Date.now() - subscribeStart;
    if (!ack || ack.ok !== true) {
      throw new Error(`Ride subscription failed for ${socket.id}: ${JSON.stringify(ack)}`);
    }
    rideSockets.push({
      socket,
      podIndex,
      rideIndex,
      zoneIndex: rideIndex % totalZones,
    });
  }

  for (let j = 0; j < totalZoneSockets; j += 1) {
    const podIndex = j % totalPods;
    const zoneIndex = j % totalZones;
    const socket = new FakeSocket(`sock_zone_${j}`, 'admin');
    const pod = pods[podIndex];
    const connectStart = Date.now();
    await pod.gateway.handleConnection(socket);
    connectMs += Date.now() - connectStart;
    const subscribeStart = Date.now();
    const ack = await pod.gateway.handleZoneSubscribe(socket, {
      zoneId: `zone_${zoneIndex}`,
    });
    subscribeMs += Date.now() - subscribeStart;
    if (!ack || ack.ok !== true) {
      throw new Error(`Zone subscription failed for ${socket.id}: ${JSON.stringify(ack)}`);
    }
    zoneSockets.push({ socket, podIndex, zoneIndex });
  }

  const activeChannelsAfterSubscribe = pods.reduce(
    (sum, pod) => sum + pod.gateway.getActiveChannelCount(),
    0,
  );

  const publishStart = Date.now();
  for (let rideIndex = 0; rideIndex < totalRides; rideIndex += 1) {
    const row = rows[rideIndex];
    const event = {
      seq: 2,
      type: 'ride.state_changed',
      data: { from: 'in_progress', to: 'arrived_drop', status: 'arrived_drop' },
      sentAt: new Date().toISOString(),
    };
    row.events.push({ ...event, rideId: row.rideId });
    row.eventSequence = 2;
    await publisher.publishRideEvent({
      companyId: COMPANY_ID,
      rideId: row.rideId,
      zoneId: row.zoneId,
      city: CITY,
      event,
    });
  }
  const publishMs = Date.now() - publishStart;

  let deliveredEvents = 0;
  let isolationFailures = 0;
  let duplicateFailures = 0;
  for (const entry of rideSockets) {
    const events = entry.socket.events('ride:event');
    deliveredEvents += events.length;
    const expectedRideId = `rd_load_${entry.rideIndex}`;
    if (events.length !== 1) duplicateFailures += 1;
    if (
      events.length !== 1 ||
      Number(events[0]?.seq) !== 2 ||
      String(events[0]?.rideId) !== expectedRideId ||
      String(events[0]?.room) !== `ride:${expectedRideId}`
    ) {
      isolationFailures += 1;
    }
  }

  let zoneDeliveredEvents = 0;
  let zoneIsolationFailures = 0;
  let expectedZoneEvents = 0;
  for (const entry of zoneSockets) {
    const events = entry.socket.events('zone:event');
    zoneDeliveredEvents += events.length;
    const ridesInZone = rows.filter((_, index) => index % totalZones === entry.zoneIndex).length;
    expectedZoneEvents += ridesInZone;
    const wrongZone = events.some(
      (event) =>
        String(event?.zoneId) !== `zone_${entry.zoneIndex}` ||
        String(event?.room) !== `zone:zone_${entry.zoneIndex}` ||
        Number(event?.envelope?.seq) !== 2 ||
        String(event?.envelope?.rideId) !== String(event?.rideId),
    );
    const wrongRide = events.some((event) => {
      const expectedRow = rows.find((row) => row.rideId === event?.rideId);
      return !expectedRow || expectedRow.zoneId !== `zone_${entry.zoneIndex}`;
    });
    if (events.length !== ridesInZone || wrongZone || wrongRide) zoneIsolationFailures += 1;
  }

  // Reconnect a sample of ride sockets on another pod from lastSeq=1 and verify
  // persisted-event replay resumes exactly the missed seq=2 once.
  let resumeChecks = 0;
  let resumeFailures = 0;
  const stride = Math.max(1, Math.floor(totalSockets / Math.max(1, resumeSockets)));
  for (let i = 0, checked = 0; i < rideSockets.length && checked < resumeSockets; i += stride, checked += 1) {
    resumeChecks += 1;
    const oldEntry = rideSockets[i];
    const oldPod = pods[oldEntry.podIndex];
    oldPod.gateway.handleDisconnect(oldEntry.socket);
    const newPodIndex = (oldEntry.podIndex + 1) % totalPods;
    const newPod = pods[newPodIndex];
    const newSocket = new FakeSocket(`sock_resume_${checked}`, 'customer');
    await newPod.gateway.handleConnection(newSocket);
    const ack = await newPod.gateway.handleRideSubscribe(newSocket, {
      rideId: `rd_load_${oldEntry.rideIndex}`,
      lastSeq: 1,
      resume: true,
    });
    const events = newSocket.events('ride:event');
    if (
      !ack ||
      ack.ok !== true ||
      ack.replayed !== 1 ||
      events.length !== 1 ||
      Number(events[0]?.seq) !== 2 ||
      String(events[0]?.rideId) !== `rd_load_${oldEntry.rideIndex}`
    ) {
      resumeFailures += 1;
    }
  }

  const finishedAt = new Date().toISOString();
  const report = {
    startedAt,
    finishedAt,
    mode: 'in-process-gateway-multi-pod-memory-pubsub',
    sockets: totalSockets,
    rides: totalRides,
    pods: totalPods,
    zones: totalZones,
    zoneSockets: totalZoneSockets,
    resumeSockets: resumeChecks,
    connectMs,
    subscribeMs,
    publishMs,
    publishRidesPerSecond: publishMs > 0 ? Math.round((totalRides / publishMs) * 1000) : null,
    activeChannelsAfterSubscribe,
    deliveredEvents,
    expectedEvents: totalSockets,
    duplicateFailures,
    isolationFailures,
    zoneDeliveredEvents,
    expectedZoneEvents,
    zoneIsolationFailures,
    resumeChecks,
    resumeFailures,
    passed:
      isolationFailures === 0 &&
      duplicateFailures === 0 &&
      zoneIsolationFailures === 0 &&
      resumeFailures === 0 &&
      deliveredEvents === totalSockets &&
      zoneDeliveredEvents === expectedZoneEvents,
    wallMs: Date.now() - wallStart,
  };

  const evidenceDir = path.join(ROOT, 'backups');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const evidencePath = path.join(evidenceDir, `rides-realtime-load-${stamp}.json`);
  fs.writeFileSync(evidencePath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log(`Evidence: ${evidencePath}`);

  await Promise.allSettled(pods.map((pod) => pod.gateway.onModuleDestroy()));
  await Promise.allSettled(pods.map((pod) => pod.pubsub.onModuleDestroy()));
  await publisher.onModuleDestroy().catch(() => undefined);
  process.exit(report.passed ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
