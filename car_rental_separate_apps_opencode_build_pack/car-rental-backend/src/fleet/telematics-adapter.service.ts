import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as net from 'net';
import * as tls from 'tls';
import * as https from 'https';
import { TelematicsDevice, TelematicsDeviceDocument } from './schemas/telematics-device.schema';
import { decryptValue } from '../common/security/field-encryption';

export interface NormalizedTelemetry {
  at: Date;
  lat?: number;
  lng?: number;
  speedKph: number;
  odometer: number;
  engineHours: number;
  fuelLevelPct?: number;
  fuelLitres?: number;
  ignition: boolean;
  raw: Record<string, any>;
}

export type AdapterAuth =
  | { kind: 'tls'; device: any }
  | { kind: 'mqtt'; deviceId: string; token: string; topic?: string };

export type IngestHandler = (auth: AdapterAuth, records: NormalizedTelemetry[]) => Promise<number>;

function pick(...values: any[]) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function numberOr(value: any, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : fallback;
}

function parseDate(value: any): Date {
  if (value === undefined || value === null || value === '') return new Date();
  if (typeof value === 'number') {
    const ms = value < 10_000_000_000 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isFinite(date.getTime()) ? date : new Date();
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : new Date();
}

function parseBool(value: any): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  return ['true', '1', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

function sanitizeRaw(value: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, item] of Object.entries(value || {}).slice(0, 40)) {
    if (/token|secret|password|authorization|api[_-]?key/i.test(key)) continue;
    if (typeof item === 'string') out[key] = item.slice(0, 200);
    else if (typeof item === 'number' || typeof item === 'boolean') out[key] = item;
  }
  return out;
}

/**
 * Normalises flat and nested OEM/TLS/MQTT telemetry into the internal shape.
 * Supports arrays of positions and common timestamp units.
 */
export function normalizeTelematicsPayload(raw: any): NormalizedTelemetry[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Telemetry payload must be an object');
  }
  const envelope = raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data) ? raw.data : raw;
  const items: any[] = Array.isArray(envelope.positions)
    ? envelope.positions
    : Array.isArray(raw.positions)
      ? raw.positions
      : [raw];
  if (!items.length) throw new Error('Telemetry payload has no positions');
  return items.slice(0, 200).map((item) => {
    const merged = { ...envelope, ...(item && typeof item === 'object' ? item : {}) };
    const position =
      merged.position && typeof merged.position === 'object'
        ? merged.position
        : merged.gps && typeof merged.gps === 'object'
          ? merged.gps
          : merged;
    const latRaw = pick(
      position.lat,
      position.latitude,
      merged.lat,
      merged.latitude,
      merged.gps?.lat,
      merged.gps?.latitude,
    );
    const lngRaw = pick(
      position.lng,
      position.lon,
      position.long,
      position.longitude,
      merged.lng,
      merged.lon,
      merged.long,
      merged.longitude,
      merged.gps?.lng,
      merged.gps?.lon,
      merged.gps?.longitude,
    );
    const lat = latRaw === undefined ? undefined : Number(latRaw);
    const lng = lngRaw === undefined ? undefined : Number(lngRaw);
    if (lat !== undefined && (!Number.isFinite(lat) || lat < -90 || lat > 90)) {
      throw new Error('Invalid latitude');
    }
    if (lng !== undefined && (!Number.isFinite(lng) || lng < -180 || lng > 180)) {
      throw new Error('Invalid longitude');
    }
    const fuelPctRaw = pick(
      merged.fuelLevelPct,
      merged.fuel_level_pct,
      merged.fuelPct,
      merged.fuel,
      position.fuel,
    );
    const fuelLitresRaw = pick(merged.fuelLitres, merged.fuel_litres, merged.fuel_liters);
    const fuelLevelPct = fuelPctRaw === undefined ? undefined : Number(fuelPctRaw);
    const fuelLitres = fuelLitresRaw === undefined ? undefined : Number(fuelLitresRaw);
    return {
      at: parseDate(pick(merged.at, merged.timestamp, merged.ts, merged.time, merged.gpsTime)),
      lat,
      lng,
      speedKph: numberOr(
        pick(merged.speedKph, merged.speed_kph, merged.speed, position.speed, merged.gps?.speed),
        0,
      ),
      odometer: numberOr(
        pick(merged.odometer, merged.totalDistance, merged.odo, merged.mileage),
        0,
      ),
      engineHours: numberOr(pick(merged.engineHours, merged.engine_hours, merged.hours), 0),
      fuelLevelPct:
        fuelLevelPct === undefined || !Number.isFinite(fuelLevelPct)
          ? undefined
          : Math.max(0, Math.min(100, fuelLevelPct)),
      fuelLitres:
        fuelLitres === undefined || !Number.isFinite(fuelLitres) ? undefined : Math.max(0, fuelLitres),
      ignition: parseBool(
        pick(merged.ignition, merged.acc, merged.ignitionStatus, position.ignition),
      ),
      raw: sanitizeRaw(merged),
    };
  });
}

export function normalizeCertFingerprint(value: unknown): string | undefined {
  const clean = String(value || '')
    .trim()
    .replace(/^sha256:/i, '')
    .replace(/:/g, '')
    .toLowerCase();
  if (!clean) return undefined;
  if (!/^[a-f0-9]{64}$/.test(clean)) throw new Error('TLS fingerprint must be a SHA-256 hex value');
  return clean;
}

// ---- Minimal MQTT 3.1.1 codec (QoS 0/1 publish, subscribe, connect/ping) ----

function mqttString(value: string): Buffer {
  const body = Buffer.from(String(value), 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(body.length, 0);
  return Buffer.concat([len, body]);
}

function mqttRemainingLength(length: number): Buffer {
  const bytes: number[] = [];
  let value = length;
  do {
    let digit = value % 128;
    value = Math.floor(value / 128);
    if (value > 0) digit |= 128;
    bytes.push(digit);
  } while (value > 0);
  return Buffer.from(bytes);
}

export function encodeMqttConnect(input: {
  clientId: string;
  username?: string;
  password?: string;
  keepaliveSeconds?: number;
  clean?: boolean;
}): Buffer {
  const clean = input.clean !== false;
  let flags = clean ? 0x02 : 0;
  const payload: Buffer[] = [mqttString(input.clientId)];
  if (input.username) {
    flags |= 0x80;
    payload.push(mqttString(input.username));
    if (input.password) {
      flags |= 0x40;
      payload.push(mqttString(input.password));
    }
  }
  const variable = Buffer.concat([
    mqttString('MQTT'),
    Buffer.from([0x04, flags]),
    (() => {
      const buf = Buffer.alloc(2);
      buf.writeUInt16BE(input.keepaliveSeconds ?? 60, 0);
      return buf;
    })(),
  ]);
  const body = Buffer.concat([variable, ...payload]);
  return Buffer.concat([Buffer.from([0x10]), mqttRemainingLength(body.length), body]);
}

export function encodeMqttSubscribe(packetId: number, topic: string): Buffer {
  const id = Buffer.alloc(2);
  id.writeUInt16BE(packetId & 0xffff, 0);
  const body = Buffer.concat([id, mqttString(topic), Buffer.from([0x01])]);
  return Buffer.concat([Buffer.from([0x82]), mqttRemainingLength(body.length), body]);
}

export function encodeMqttPublish(
  topic: string,
  payload: unknown,
  qos = 0,
  packetId = 1,
): Buffer {
  const bodyPayload = Buffer.from(
    typeof payload === 'string' ? payload : JSON.stringify(payload),
    'utf8',
  );
  const parts: Buffer[] = [mqttString(topic)];
  if (qos > 0) {
    const id = Buffer.alloc(2);
    id.writeUInt16BE(packetId & 0xffff, 0);
    parts.push(id);
  }
  parts.push(bodyPayload);
  const body = Buffer.concat(parts);
  const header = 0x30 | ((qos & 0x03) << 1);
  return Buffer.concat([Buffer.from([header]), mqttRemainingLength(body.length), body]);
}

export function encodeMqttPing(): Buffer {
  return Buffer.from([0xc0, 0x00]);
}

export function encodeMqttDisconnect(): Buffer {
  return Buffer.from([0xe0, 0x00]);
}

interface MqttPacket {
  type: number;
  flags: number;
  topic?: string;
  payload?: Buffer;
}

export function parseMqttBuffer(buffer: Buffer): { packets: MqttPacket[]; rest: Buffer } {
  const packets: MqttPacket[] = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const first = buffer[offset];
    let multiplier = 1;
    let remaining = 0;
    let pos = offset + 1;
    let complete = false;
    while (pos < buffer.length) {
      const digit = buffer[pos++];
      remaining += (digit & 127) * multiplier;
      if ((digit & 128) === 0) {
        complete = true;
        break;
      }
      multiplier *= 128;
      if (pos - offset > 5) throw new Error('Malformed MQTT remaining length');
    }
    if (!complete || pos + remaining > buffer.length) break;
    const body = buffer.subarray(pos, pos + remaining);
    const packet: MqttPacket = { type: first >> 4, flags: first & 0x0f };
    if (packet.type === 3 && body.length >= 2) {
      const topicLength = body.readUInt16BE(0);
      const topic = body.subarray(2, 2 + topicLength).toString('utf8');
      const qos = (packet.flags >> 1) & 0x03;
      let cursor = 2 + topicLength + (qos > 0 ? 2 : 0);
      packet.topic = topic;
      packet.payload = body.subarray(cursor);
    }
    packets.push(packet);
    offset = pos + remaining;
  }
  return { packets, rest: buffer.subarray(offset) };
}

@Injectable()
export class TelematicsAdapterService implements OnModuleDestroy {
  private readonly logger = new Logger(TelematicsAdapterService.name);
  private handler: IngestHandler | null = null;
  private tlsServer: tls.Server | null = null;
  private mqttSocket: tls.TLSSocket | net.Socket | null = null;
  private mqttConnected = false;
  private mqttBuffer = Buffer.alloc(0);
  private mqttPingTimer: NodeJS.Timeout | null = null;
  private mqttReconnectTimer: NodeJS.Timeout | null = null;
  private mqttBackoffMs = 1000;
  private destroyed = false;

  constructor(
    @InjectModel(TelematicsDevice.name)
    private readonly devices: Model<TelematicsDeviceDocument>,
  ) {}

  setIngestHandler(handler: IngestHandler) {
    this.handler = handler;
  }

  private file(path: string): Buffer {
    return fs.readFileSync(path);
  }

  private hasFiles(...keys: string[]): boolean {
    return keys.every((key) => {
      const value = String(process.env[key] || '').trim();
      return Boolean(value) && fs.existsSync(value);
    });
  }

  /** Starts configured inbound adapters (mTLS listener and MQTT client). */
  start() {
    this.destroyed = false;
    this.startTlsListener();
    this.startMqttClient();
  }

  private startTlsListener() {
    if (!this.hasFiles('TELEMATICS_TLS_CERT_FILE', 'TELEMATICS_TLS_KEY_FILE', 'TELEMATICS_TLS_CA_FILE')) {
      return;
    }
    try {
      this.tlsServer = tls.createServer(
        {
          cert: this.file(String(process.env.TELEMATICS_TLS_CERT_FILE)),
          key: this.file(String(process.env.TELEMATICS_TLS_KEY_FILE)),
          ca: this.file(String(process.env.TELEMATICS_TLS_CA_FILE)),
          requestCert: true,
          rejectUnauthorized: true,
          minVersion: 'TLSv1.2',
        },
        (socket) => this.handleTlsSocket(socket),
      );
      this.tlsServer.on('tlsClientError', () => {
        this.logger.warn('Telematics TLS listener rejected a client handshake');
      });
      const port = Number(process.env.TELEMATICS_TLS_PORT || 9443);
      this.tlsServer.listen(port, String(process.env.TELEMATICS_TLS_HOST || '0.0.0.0'), () => {
        this.logger.log(`Telematics mTLS listener started on :${port}`);
      });
    } catch (err: any) {
      this.logger.warn(`Telematics TLS listener disabled: ${err?.message || err}`);
      this.tlsServer = null;
    }
  }

  private handleTlsSocket(socket: tls.TLSSocket) {
    let buffer = '';
    const respond = (payload: any) => {
      try {
        socket.write(`${JSON.stringify(payload)}\n`);
      } catch {
        /* ignore */
      }
    };
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      while (buffer.includes('\n')) {
        const index = buffer.indexOf('\n');
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        void this.handleTlsLine(socket, line).then(respond).catch((err: any) => {
          respond({ ok: false, error: String(err?.message || 'ingest failed').slice(0, 200) });
        });
      }
      if (buffer.length > 512 * 1024) {
        respond({ ok: false, error: 'payload too large' });
        socket.destroy();
      }
    });
    socket.on('error', () => undefined);
  }

  private async handleTlsLine(socket: tls.TLSSocket, line: string) {
    if (!this.handler) return { ok: false, error: 'ingest handler not ready' };
    const cert = socket.getPeerCertificate?.(true);
    const fingerprint = normalizeCertFingerprint(cert?.fingerprint256);
    if (!fingerprint) return { ok: false, error: 'client certificate required' };
    const device: any = await this.devices
      .findOne({ tlsFingerprint: fingerprint, status: 'active' })
      .lean();
    if (!device) return { ok: false, error: 'unrecognized client certificate' };
    let parsed: any;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { ok: false, error: 'invalid JSON' };
    }
    const records = normalizeTelematicsPayload(parsed);
    const accepted = await this.handler({ kind: 'tls', device }, records);
    return { ok: true, accepted };
  }

  private mqttUrl(): URL | null {
    const raw = String(process.env.TELEMATICS_MQTT_URL || '').trim();
    if (!raw) return null;
    try {
      const url = new URL(raw);
      if (!['mqtt:', 'mqtts:'].includes(url.protocol)) return null;
      if (
        url.protocol === 'mqtt:' &&
        process.env.NODE_ENV === 'production' &&
        String(process.env.TELEMATICS_MQTT_ALLOW_PLAIN || '').toLowerCase() !== 'true'
      ) {
        return null;
      }
      return url;
    } catch {
      return null;
    }
  }

  private startMqttClient() {
    const url = this.mqttUrl();
    if (!url) return;
    const port = Number(url.port || (url.protocol === 'mqtts:' ? 8883 : 1883));
    const host = url.hostname;
    const connectOptions: any = { host, port };
    if (url.protocol === 'mqtts:') {
      connectOptions.rejectUnauthorized = true;
      if (process.env.TELEMATICS_MQTT_CA_FILE && fs.existsSync(String(process.env.TELEMATICS_MQTT_CA_FILE))) {
        connectOptions.ca = this.file(String(process.env.TELEMATICS_MQTT_CA_FILE));
      }
      if (process.env.TELEMATICS_MQTT_CERT_FILE && fs.existsSync(String(process.env.TELEMATICS_MQTT_CERT_FILE))) {
        connectOptions.cert = this.file(String(process.env.TELEMATICS_MQTT_CERT_FILE));
      }
      if (process.env.TELEMATICS_MQTT_KEY_FILE && fs.existsSync(String(process.env.TELEMATICS_MQTT_KEY_FILE))) {
        connectOptions.key = this.file(String(process.env.TELEMATICS_MQTT_KEY_FILE));
      }
      if (String(process.env.TELEMATICS_MQTT_CA_FILE || '').trim()) {
        connectOptions.minVersion = 'TLSv1.2';
      }
    }
    const socket =
      url.protocol === 'mqtts:' ? tls.connect(connectOptions) : net.connect(port, host);
    this.mqttSocket = socket;
    this.mqttBuffer = Buffer.alloc(0);
    const username = decodeURIComponent(url.username || process.env.TELEMATICS_MQTT_USERNAME || '');
    const password = decodeURIComponent(url.password || process.env.TELEMATICS_MQTT_PASSWORD || '');
    const clientId =
      process.env.TELEMATICS_MQTT_CLIENT_ID || `wheelhouse-${crypto.randomBytes(6).toString('hex')}`;
    const onReady = () => {
      this.mqttConnected = true;
      this.mqttBackoffMs = 1000;
      this.mqttSocket?.write(
        encodeMqttConnect({ clientId, username: username || undefined, password: password || undefined }),
      );
      const topic = String(process.env.TELEMATICS_MQTT_TOPIC || 'telematics/+/telemetry');
      this.mqttSocket?.write(encodeMqttSubscribe(1, topic));
      if (this.mqttPingTimer) clearInterval(this.mqttPingTimer);
      this.mqttPingTimer = setInterval(() => {
        if (this.mqttConnected) this.mqttSocket?.write(encodeMqttPing());
      }, 30_000);
      this.mqttPingTimer.unref?.();
      this.logger.log('Telematics MQTT adapter connected');
    };
    if (url.protocol === 'mqtts:') socket.once('secureConnect', onReady);
    else socket.once('connect', onReady);
    socket.on('data', (chunk: Buffer) => {
      this.mqttBuffer = Buffer.concat([this.mqttBuffer, chunk]);
      if (this.mqttBuffer.length > 1024 * 1024) {
        this.mqttBuffer = Buffer.alloc(0);
        return;
      }
      try {
        const { packets, rest } = parseMqttBuffer(this.mqttBuffer);
        this.mqttBuffer = Buffer.from(rest);
        for (const packet of packets) void this.handleMqttPacket(packet);
      } catch {
        this.mqttBuffer = Buffer.alloc(0);
      }
    });
    const reconnect = () => {
      this.mqttConnected = false;
      this.mqttSocket = null;
      if (this.mqttPingTimer) clearInterval(this.mqttPingTimer);
      if (this.destroyed) return;
      const delay = this.mqttBackoffMs;
      this.mqttBackoffMs = Math.min(this.mqttBackoffMs * 2, 30_000);
      this.mqttReconnectTimer = setTimeout(() => this.startMqttClient(), delay);
      this.mqttReconnectTimer.unref?.();
    };
    socket.on('error', () => undefined);
    socket.on('close', reconnect);
  }

  private async handleMqttPacket(packet: MqttPacket) {
    if (packet.type !== 3 || !packet.topic || !this.handler) return;
    let body: any;
    try {
      body = JSON.parse((packet.payload || Buffer.alloc(0)).toString('utf8'));
    } catch {
      return;
    }
    const parts = packet.topic.split('/').filter(Boolean);
    const derived =
      parts.find((part) => !['telematics', 'telemetry', 'position', 'positions'].includes(part)) ||
      '';
    const deviceId = String(body?.deviceId || body?.imei || body?.data?.deviceId || derived || '').trim();
    const token = String(body?.token || body?.secret || body?.data?.token || '').trim();
    if (!deviceId || !token) {
      this.logger.warn('Telematics MQTT message rejected: missing device credentials');
      return;
    }
    try {
      const records = normalizeTelematicsPayload(body?.data ?? body);
      await this.handler({ kind: 'mqtt', deviceId, token, topic: packet.topic }, records);
    } catch (err: any) {
      this.logger.warn(`Telematics MQTT ingest failed: ${String(err?.message || err).slice(0, 200)}`);
    }
  }

  private async httpsPost(
    urlString: string,
    body: string,
    headers: Record<string, string>,
    options: https.RequestOptions = {},
  ): Promise<{ status: number; text: string }> {
    const url = new URL(urlString);
    if (url.protocol !== 'https:') throw new Error('Transport must use HTTPS');
    return new Promise((resolve, reject) => {
      const req = https.request(
        url,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(body)),
            ...headers,
          },
          timeout: 7000,
          rejectUnauthorized: true,
          ...options,
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            if (text.length < 65536) text += chunk;
          });
          res.on('end', () => resolve({ status: Number(res.statusCode || 0), text }));
        },
      );
      req.on('timeout', () => {
        req.destroy(new Error('Command transport timed out'));
      });
      req.on('error', reject);
      req.write(body);
      req.end();
    });
  }

  /** Dispatches an immobilizer command to the device protocol adapter. */
  async dispatchCommand(
    device: any,
    command: { _id: any; companyId: string; vehicleId: string; deviceId?: string; command: string; reason?: string; requestedBy?: string },
  ): Promise<{ sent: boolean; reference?: string; error?: string }> {
    const secret = String(decryptValue(device?.secretEnc) || '');
    if (!secret) {
      return { sent: false, error: 'Device signing secret unavailable; rotate the device secret first' };
    }
    const base = {
      commandId: String(command._id),
      companyId: String(command.companyId),
      vehicleId: String(command.vehicleId),
      deviceId: String(device.deviceId),
      command: command.command,
      reason: command.reason || '',
      requestedBy: command.requestedBy || '',
      issuedAt: new Date().toISOString(),
      nonce: crypto.randomBytes(12).toString('base64url'),
    };
    const signature = crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(base))
      .digest('hex');
    const payload = { ...base, signature };

    if (device.protocol === 'mqtt') {
      if (!this.mqttConnected || !this.mqttSocket) {
        return { sent: false, error: 'MQTT adapter is not connected or TELEMATICS_MQTT_URL is not configured' };
      }
      const topic = `telematics/${device.deviceId}/command`;
      this.mqttSocket.write(encodeMqttPublish(topic, payload, 0));
      return { sent: true, reference: `mqtt:${topic}` };
    }

    if (device.protocol === 'obd') {
      return { sent: false, error: 'Direct OBD immobilizer control is not supported; use a supported tracker adapter' };
    }

    const url = String(
      device.metadata?.commandUrl ||
        (device.protocol === 'oem_tls'
          ? process.env.TELEMATICS_OEM_COMMAND_URL
          : process.env.TELEMATICS_COMMAND_WEBHOOK_URL) ||
        '',
    ).trim();
    if (!url) {
      return {
        sent: false,
        error:
          device.protocol === 'oem_tls'
            ? 'OEM command URL is not configured (device metadata.commandUrl or TELEMATICS_OEM_COMMAND_URL)'
            : 'Command webhook URL is not configured (device metadata.commandUrl or TELEMATICS_COMMAND_WEBHOOK_URL)',
      };
    }
    if (!/^https:\/\//i.test(url)) return { sent: false, error: 'Command URL must use HTTPS' };

    const tlsOptions: https.RequestOptions = {};
    if (device.protocol === 'oem_tls') {
      if (
        !this.hasFiles('TELEMATICS_MTLS_CERT_FILE', 'TELEMATICS_MTLS_KEY_FILE', 'TELEMATICS_MTLS_CA_FILE')
      ) {
        return {
          sent: false,
          error:
            'OEM mTLS client certificate files are not configured (TELEMATICS_MTLS_CERT_FILE/KEY_FILE/CA_FILE)',
        };
      }
      tlsOptions.cert = this.file(String(process.env.TELEMATICS_MTLS_CERT_FILE));
      tlsOptions.key = this.file(String(process.env.TELEMATICS_MTLS_KEY_FILE));
      tlsOptions.ca = this.file(String(process.env.TELEMATICS_MTLS_CA_FILE));
    }
    const token = String(process.env.TELEMATICS_COMMAND_TOKEN || '').trim();
    try {
      const response = await this.httpsPost(
        url,
        JSON.stringify(payload),
        {
          'x-telematics-signature': signature,
          'x-telematics-command-id': base.commandId,
          'x-telematics-device-id': base.deviceId,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        tlsOptions,
      );
      if (response.status < 200 || response.status >= 300) {
        return { sent: false, error: `Command endpoint returned HTTP ${response.status}` };
      }
      let reference = `http:${response.status}`;
      try {
        const parsed = JSON.parse(response.text);
        reference = String(parsed?.reference || parsed?.id || reference).slice(0, 200);
      } catch {
        /* non-JSON ack */
      }
      return { sent: true, reference };
    } catch (err: any) {
      return { sent: false, error: String(err?.message || 'Command dispatch failed').slice(0, 300) };
    }
  }

  status() {
    const url = this.mqttUrl();
    return {
      inboundTls: {
        enabled: Boolean(this.tlsServer),
        port: this.tlsServer ? Number(process.env.TELEMATICS_TLS_PORT || 9443) : null,
        requiresClientCertificate: true,
      },
      mqtt: {
        configured: Boolean(url),
        connected: this.mqttConnected,
        tls: url ? url.protocol === 'mqtts:' : false,
      },
      commandTransports: {
        webhookConfigured: Boolean(process.env.TELEMATICS_COMMAND_WEBHOOK_URL),
        oemTlsConfigured: Boolean(process.env.TELEMATICS_OEM_COMMAND_URL) &&
          this.hasFiles('TELEMATICS_MTLS_CERT_FILE', 'TELEMATICS_MTLS_KEY_FILE', 'TELEMATICS_MTLS_CA_FILE'),
        mqttConfigured: Boolean(url),
      },
    };
  }

  onModuleDestroy() {
    this.destroyed = true;
    if (this.mqttPingTimer) clearInterval(this.mqttPingTimer);
    if (this.mqttReconnectTimer) clearTimeout(this.mqttReconnectTimer);
    try {
      if (this.mqttSocket) {
        this.mqttSocket.write(encodeMqttDisconnect());
        this.mqttSocket.end();
      }
    } catch {
      /* ignore */
    }
    try {
      this.tlsServer?.close();
    } catch {
      /* ignore */
    }
  }
}
