import { Injectable } from '@nestjs/common';
import type { DeliveryRealtimePrincipal } from './delivery-realtime.types';

export interface DeliveryPresenceRecord {
  socketId: string;
  principal: DeliveryRealtimePrincipal;
  connectedAt: Date;
  lastHeartbeatAt: Date;
  rooms: string[];
}

export interface DeliveryPresenceInput {
  socketId: string;
  principal: DeliveryRealtimePrincipal;
  rooms?: string[];
  now?: Date;
}

function cloneRecord(record: DeliveryPresenceRecord): DeliveryPresenceRecord {
  return {
    ...record,
    principal: { ...record.principal },
    rooms: [...record.rooms],
  };
}

/**
 * In-process delivery socket presence registry (Chunk 4.1).
 * Tracks connected socket -> verified principal, last heartbeat and room
 * memberships; `sweepStale` powers heartbeat-timeout/disconnect detection.
 */
@Injectable()
export class DeliveryPresenceService {
  private readonly records = new Map<string, DeliveryPresenceRecord>();

  register(input: DeliveryPresenceInput): DeliveryPresenceRecord {
    const socketId = String(input?.socketId || '').trim();
    if (!socketId) throw new Error('socketId is required');
    const now = input.now instanceof Date ? input.now : new Date();
    const record: DeliveryPresenceRecord = {
      socketId,
      principal: { ...input.principal },
      connectedAt: now,
      lastHeartbeatAt: now,
      rooms: [...new Set((input.rooms ?? []).map(String).filter(Boolean))],
    };
    this.records.set(socketId, record);
    return cloneRecord(record);
  }

  heartbeat(socketId: string, now: Date = new Date()): DeliveryPresenceRecord | null {
    const record = this.records.get(String(socketId));
    if (!record) return null;
    record.lastHeartbeatAt = now;
    return cloneRecord(record);
  }

  addRoom(socketId: string, room: string): boolean {
    const record = this.records.get(String(socketId));
    if (!record) return false;
    if (room && !record.rooms.includes(room)) record.rooms.push(room);
    return true;
  }

  removeRoom(socketId: string, room: string): boolean {
    const record = this.records.get(String(socketId));
    if (!record) return false;
    record.rooms = record.rooms.filter((entry) => entry !== room);
    return true;
  }

  get(socketId: string): DeliveryPresenceRecord | null {
    const record = this.records.get(String(socketId));
    return record ? cloneRecord(record) : null;
  }

  list(): DeliveryPresenceRecord[] {
    return [...this.records.values()].map(cloneRecord);
  }

  count(): number {
    return this.records.size;
  }

  /** Remove a socket and return its last presence snapshot. */
  remove(socketId: string): DeliveryPresenceRecord | null {
    const id = String(socketId);
    const record = this.records.get(id);
    if (!record) return null;
    this.records.delete(id);
    return cloneRecord(record);
  }

  /** Remove sockets whose last heartbeat is at least `timeoutMs` old. */
  sweepStale(now: Date, timeoutMs: number): DeliveryPresenceRecord[] {
    const stale: DeliveryPresenceRecord[] = [];
    const thresholdMs = Number.isFinite(Number(timeoutMs)) ? Math.max(0, Number(timeoutMs)) : 0;
    for (const [socketId, record] of [...this.records.entries()]) {
      if (now.getTime() - record.lastHeartbeatAt.getTime() >= thresholdMs) {
        stale.push(cloneRecord(record));
        this.records.delete(socketId);
      }
    }
    return stale.sort((a, b) => a.socketId.localeCompare(b.socketId));
  }

  clear(): void {
    this.records.clear();
  }
}
