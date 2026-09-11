import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

@Injectable()
export class IndexCleanupService implements OnApplicationBootstrap {
  private readonly logger = new Logger(IndexCleanupService.name);

  constructor(@InjectConnection() private conn: Connection) {}

  async onApplicationBootstrap() {
    await this.cleanupObsoleteIndexes();
  }

  async cleanupObsoleteIndexes() {
    const db = this.conn.db;
    if (!db) return;

    const targets = [
      { col: 'leads', idx: 'leadNumber_1' },
      { col: 'customers', idx: 'customerNumber_1' },
      { col: 'bookings', idx: 'bookingNumber_1' },
      { col: 'quotes', idx: 'quoteNumber_1' },
      { col: 'invoices', idx: 'invoiceNumber_1' },
      { col: 'payments', idx: 'paymentNumber_1' },
      { col: 'rides', idx: 'rideNumber_1' },
    ];

    for (const item of targets) {
      try {
        const exists = await db.collection(item.col).indexExists(item.idx);
        if (exists) {
          await db.collection(item.col).dropIndex(item.idx);
          this.logger.warn(`Dropped obsolete global unique index ${item.idx} on ${item.col}`);
        }
      } catch (err: any) {
        // Silently continue if collection doesn't exist yet
        this.logger.debug(`Index cleanup check for ${item.col}.${item.idx}: ${err.message}`);
      }
    }
  }
}
