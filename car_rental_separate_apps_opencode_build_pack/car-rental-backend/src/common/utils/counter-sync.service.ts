import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { CounterService } from './counter.service';

interface CounterSpec {
  sequence: string;
  collection: string;
  field: string;
  prefix: string;
}

/**
 * Seeded or imported data can arrive with human-readable numbers (LD-000024)
 * while the `counters` collection is still at 0. The next generated number then
 * collides with an existing record and every create fails with a duplicate-key
 * error.
 *
 * On boot we raise each counter to the highest number actually present in its
 * collection. `ensureMin` uses `$max`, so this is safe to run on every start and
 * never moves a counter backwards.
 */
@Injectable()
export class CounterSyncService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CounterSyncService.name);

  private static readonly SPECS: CounterSpec[] = [
    { sequence: 'lead', collection: 'leads', field: 'leadNumber', prefix: 'LD-' },
    { sequence: 'booking', collection: 'bookings', field: 'bookingNumber', prefix: 'BK-' },
    { sequence: 'quote', collection: 'quotes', field: 'quoteNumber', prefix: 'QT-' },
    { sequence: 'customer', collection: 'customers', field: 'customerNumber', prefix: 'CU-' },
    { sequence: 'payment', collection: 'payments', field: 'paymentNumber', prefix: 'PAY-' },
    { sequence: 'invoice', collection: 'invoices', field: 'invoiceNumber', prefix: 'INV-' },
    { sequence: 'ride', collection: 'rides', field: 'rideNumber', prefix: 'RD-' },
    { sequence: 'expense', collection: 'expenses', field: 'expenseRef', prefix: 'EXP-' },
  ];

  constructor(
    @InjectConnection() private readonly conn: Connection,
    private readonly counters: CounterService,
  ) {}

  async onApplicationBootstrap() {
    for (const spec of CounterSyncService.SPECS) {
      try {
        const rows = await this.conn
          .collection(spec.collection)
          .aggregate([
            { $match: { [spec.field]: { $regex: `^${spec.prefix}\\d+$` } } },
            {
              $project: {
                companyId: 1,
                seq: { $toInt: { $substrBytes: [`$${spec.field}`, spec.prefix.length, 20] } },
              },
            },
            { $group: { _id: '$companyId', maxSeq: { $max: '$seq' } } },
          ])
          .toArray();

        for (const row of rows as any[]) {
          if (!row?._id || !Number.isFinite(row.maxSeq)) continue;
          await this.counters.ensureMin(`${spec.sequence}:${row._id}`, row.maxSeq);
        }
      } catch (error: any) {
        this.logger.warn(`Counter sync skipped for ${spec.sequence}: ${error?.message ?? error}`);
      }
    }
  }
}
