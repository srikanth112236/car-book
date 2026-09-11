const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';

async function fixIndexes() {
  console.log('Connecting to MongoDB at ' + MONGODB_URI + '...');
  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;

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
        console.log('[SUCCESS] Dropped obsolete index ' + item.idx + ' from ' + item.col);
      } else {
        console.log('[INFO] Index ' + item.idx + ' not found on ' + item.col + ', skipped.');
      }
    } catch (e) {
      console.error('[ERROR] Failed dropping ' + item.idx + ' on ' + item.col + ':', e.message);
    }
  }

  console.log('\n--- VERIFICATION OF REMAINING UNIQUE INDEXES ---');
  for (const item of targets) {
    const indexes = await db.collection(item.col).indexes();
    const unique = indexes.filter((i) => i.unique);
    console.log(item.col + ' unique indexes: ' + JSON.stringify(unique.map((i) => ({ name: i.name, key: i.key }))));
  }

  await mongoose.disconnect();
  console.log('\nDone.');
}

fixIndexes().catch(console.error);
