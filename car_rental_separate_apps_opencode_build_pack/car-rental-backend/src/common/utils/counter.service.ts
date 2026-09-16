import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

@Injectable()
export class CounterService {
  constructor(@InjectConnection() private conn: Connection) {}

  async next(sequence: string, prefix = '', pad = 6): Promise<string> {    const col = this.conn.collection('counters');
    const maxRetries = 3;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const res: any = await (col as any).findOneAndUpdate(
          { _id: sequence },
          { $inc: { seq: 1 } },
          { upsert: true, returnDocument: 'after' },
        );
        // mongodb driver v6 returns the document directly; v5 and earlier wrap in { value }.
        let doc: any = res;
        if (res && typeof res === 'object' && 'value' in res && (res as any).seq === undefined) {
          doc = (res as any).value;
        }
        // Upsert edge: driver may return null on first insert; re-read.
        if (!doc) {
          doc = await col.findOne({ _id: sequence } as any);
        }
        const seq = doc?.seq ?? 1;
        return `${prefix}${String(seq).padStart(pad, '0')}`;
      } catch (e: any) {
        // Retry on duplicate-key races from concurrent upserts
        if (e?.code === 11000 && attempt < maxRetries - 1) continue;
        throw e;
      }
    }
    throw new Error(`Counter ${sequence} failed after retries`);
  }

  /**
   * Atomically raise a counter to at least `minSeq` without burning numbers
   * one-by-one. Used to self-heal sequences that fell behind seeded/manual
   * records (e.g. bookings BK-000050 exist while the counter sits at 46).
   */
  async ensureMin(sequence: string, minSeq: number): Promise<number> {
    const col = this.conn.collection('counters');
    await col.updateOne({ _id: sequence } as any, { $max: { seq: minSeq } }, { upsert: true });
    const doc: any = await col.findOne({ _id: sequence } as any);    return doc?.seq ?? minSeq;
  }
}
