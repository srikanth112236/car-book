import { Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';

export type DeliveryTraceAttribute = string | number | boolean;

export interface DeliveryTraceSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  operation: string;
  correlationId: string;
  companyId?: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  status: 'ok' | 'error';
  attributes: Record<string, DeliveryTraceAttribute>;
}

export interface DeliveryTraceHandle {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  operation: string;
  correlationId: string;
  companyId?: string;
  startedAt: string;
  startedAtMs: number;
  attributes: Record<string, DeliveryTraceAttribute>;
}

export interface DeliveryTraceInput {
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  name: string;
  operation: string;
  correlationId?: string;
  companyId?: string;
  startedAt?: Date | string;
  endedAt?: Date | string;
  durationMs?: number;
  status?: 'ok' | 'error';
  attributes?: Record<string, unknown>;
}

const DEFAULT_MAX_SPANS = 500;
const MIN_MAX_SPANS = 50;
const MAX_MAX_SPANS = 5000;
const DENIED_ATTRIBUTE_KEY = /(phone|email|token|secret|password|otp|address|name|lat|lng|geo|body|payload)/i;
const ALLOWED_ATTRIBUTE_KEY = /^[A-Za-z][A-Za-z0-9_.-]{0,60}$/;

function resolveMaxSpans(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_TRACE_MAX_SPANS;
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_MAX_SPANS;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_MAX_SPANS;
  return Math.min(MAX_MAX_SPANS, Math.max(MIN_MAX_SPANS, parsed));
}

function asDate(value: unknown, fallback: Date): Date {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return fallback;
}

function sanitizeAttributes(raw: unknown): Record<string, DeliveryTraceAttribute> {
  const out: Record<string, DeliveryTraceAttribute> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!ALLOWED_ATTRIBUTE_KEY.test(key) || DENIED_ATTRIBUTE_KEY.test(key)) continue;
    if (typeof value === 'string') out[key] = value.slice(0, 200);
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    else if (typeof value === 'boolean') out[key] = value;
  }
  return out;
}

function newSpanId(): string {
  return `sp_${randomBytes(6).toString('hex')}`;
}

/**
 * Bounded in-process trace/span store (Chunk 7.5).
 *
 * Every delivery HTTP request is tied to the `X-Correlation-Id` value as its
 * trace id and produces one sanitized span. Attribute sanitization rejects
 * PII/secret-looking keys so traces never carry phone/email/address/OTP/token
 * values. Recent spans are tenant-filtered before admin dashboard exposure.
 */
@Injectable()
export class DeliveryTracingService {
  private readonly spans: DeliveryTraceSpan[] = [];
  private readonly maxSpans: number;
  private totalRecorded = 0;
  private dropped = 0;

  constructor() {
    this.maxSpans = resolveMaxSpans(process.env);
  }

  startSpan(input: {
    name: string;
    operation: string;
    traceId?: string;
    parentSpanId?: string;
    correlationId?: string;
    companyId?: string;
    attributes?: Record<string, unknown>;
    now?: Date;
  }): DeliveryTraceHandle {
    const traceId = String(input.traceId || input.correlationId || randomUUID()).slice(0, 128);
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    return {
      traceId,
      spanId: newSpanId(),
      ...(input.parentSpanId ? { parentSpanId: input.parentSpanId } : {}),
      name: String(input.name || 'delivery.operation').slice(0, 120),
      operation: String(input.operation || 'operation').slice(0, 120),
      correlationId: String(input.correlationId || traceId).slice(0, 128),
      ...(input.companyId ? { companyId: String(input.companyId).slice(0, 120) } : {}),
      startedAt: now.toISOString(),
      startedAtMs: now.getTime(),
      attributes: sanitizeAttributes(input.attributes),
    };
  }

  finishSpan(
    handle: DeliveryTraceHandle,
    input: {
      status?: 'ok' | 'error';
      durationMs?: number;
      companyId?: string;
      attributes?: Record<string, unknown>;
      now?: Date;
    } = {},
  ): DeliveryTraceSpan {
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const computed = Math.max(0, now.getTime() - Number(handle.startedAtMs || now.getTime()));
    return this.pushSpan({
      traceId: handle.traceId,
      spanId: handle.spanId,
      ...(handle.parentSpanId ? { parentSpanId: handle.parentSpanId } : {}),
      name: handle.name,
      operation: handle.operation,
      correlationId: handle.correlationId,
      companyId: input.companyId ?? handle.companyId,
      startedAt: handle.startedAt,
      endedAt: now.toISOString(),
      durationMs: input.durationMs !== undefined && Number.isFinite(input.durationMs) ? input.durationMs : computed,
      status: input.status ?? 'ok',
      attributes: { ...handle.attributes, ...sanitizeAttributes(input.attributes) },
    });
  }

  recordSpan(input: DeliveryTraceInput): DeliveryTraceSpan {
    const now = new Date();
    const started = asDate(input.startedAt, now);
    const ended = asDate(input.endedAt, new Date(started.getTime() + Math.max(0, Number(input.durationMs) || 0)));
    const duration =
      input.durationMs !== undefined && Number.isFinite(input.durationMs)
        ? Math.max(0, Number(input.durationMs))
        : Math.max(0, ended.getTime() - started.getTime());
    const traceId = String(input.traceId || input.correlationId || randomUUID()).slice(0, 128);
    return this.pushSpan({
      traceId,
      spanId: String(input.spanId || newSpanId()).slice(0, 80),
      ...(input.parentSpanId ? { parentSpanId: String(input.parentSpanId).slice(0, 80) } : {}),
      name: String(input.name || 'delivery.operation').slice(0, 120),
      operation: String(input.operation || 'operation').slice(0, 120),
      correlationId: String(input.correlationId || traceId).slice(0, 128),
      ...(input.companyId ? { companyId: String(input.companyId).slice(0, 120) } : {}),
      startedAt: started.toISOString(),
      endedAt: ended.toISOString(),
      durationMs: duration,
      status: input.status === 'error' ? 'error' : 'ok',
      attributes: sanitizeAttributes(input.attributes),
    });
  }

  private pushSpan(span: DeliveryTraceSpan): DeliveryTraceSpan {
    this.totalRecorded += 1;
    this.spans.push(span);
    if (this.spans.length > this.maxSpans) {
      const overflow = this.spans.length - this.maxSpans;
      this.spans.splice(0, overflow);
      this.dropped += overflow;
    }
    return { ...span, attributes: { ...span.attributes } };
  }

  recent(options: { companyId?: string; limit?: number } = {}): DeliveryTraceSpan[] {
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(options.limit ?? 50) || 50)));
    const companyId = options.companyId ? String(options.companyId) : undefined;
    return this.spans
      .filter((span) => (companyId ? span.companyId === companyId : true))
      .slice()
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
      .slice(0, limit)
      .map((span) => ({ ...span, attributes: { ...span.attributes } }));
  }

  stats(): { stored: number; maxSpans: number; totalRecorded: number; dropped: number } {
    return {
      stored: this.spans.length,
      maxSpans: this.maxSpans,
      totalRecorded: this.totalRecorded,
      dropped: this.dropped,
    };
  }

  reset(): void {
    this.spans.length = 0;
    this.totalRecorded = 0;
    this.dropped = 0;
  }
}
