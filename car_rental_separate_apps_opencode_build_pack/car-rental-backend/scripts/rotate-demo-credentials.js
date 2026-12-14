require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

/**
 * Rotate the documented demo accounts away from one shared password.
 * This is an explicit local/demo operation; production must use its own
 * identity bootstrap and never ship this file.
 *
 * Usage: node scripts/rotate-demo-credentials.js
 */
const CREDENTIALS = {
  'demo@gmail.com': 'VedaOwner#2026!',
  'branch.manager@demo.local': 'VedaBranch#2026!',
  'fleet.manager@demo.local': 'VedaFleet#2026!',
  'booking.agent@demo.local': 'VedaBooking#2026!',
  'accountant@demo.local': 'VedaFinance#2026!',
  'sales1@gmail.com': 'VedaSales#2026!',
  'dispatch@demo.local': 'VedaDispatch#2026!',
  'driver1@demo.local': 'VedaDriver#2026!',
  'srikanth@gmail.com': 'VedaCustomer#2026!',
  'rahul.sharma@vedasynk.com': 'VedaPlatform#2026!',
  'priya.v@vedasynk.com': 'VedaSupport#2026!',
  'amit.patel@partner.com': 'VedaPartner#2026!',
  'finance@vedasynk.com': 'VedaBilling#2026!',
  'admin@platform.local': 'VedaSuper#2026!',
};

async function main() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
  const users = mongoose.connection.db.collection('users');
  const rotated = [];
  for (const [email, password] of Object.entries(CREDENTIALS)) {
    const user = await users.findOne({ email: email.toLowerCase() });
    if (!user) {
      console.warn(`Missing demo user: ${email}`);
      continue;
    }
    const passwordHash = await bcrypt.hash(password, 10);
    await users.updateOne(
      { _id: user._id },
      {
        $set: {
          passwordHash,
          mustChangePassword: false,
          isTemporaryPassword: false,
          status: 'active',
          tokenVersion: (user.tokenVersion || 0) + 1,
          updatedAt: new Date(),
        },
      },
    );
    rotated.push({ email, companyId: user.companyId, role: user.role });
  }

  const output = {
    generatedAt: new Date().toISOString(),
    note: 'Demo-only credentials. Do not use in production.',
    credentials: CREDENTIALS,
    rotated,
  };
  const file = path.join(__dirname, '.demo-credentials.json');
  fs.writeFileSync(file, JSON.stringify(output, null, 2));
  console.log(`Rotated ${rotated.length} demo accounts. Credentials written to ${file}`);
  console.log(JSON.stringify(CREDENTIALS, null, 2));
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error('Demo credential rotation failed:', error);
  process.exit(1);
});
