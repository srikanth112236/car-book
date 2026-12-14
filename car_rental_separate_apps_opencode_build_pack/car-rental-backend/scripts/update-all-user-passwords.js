require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { randomInt } = require('crypto');

function generateTempPassword(name, role = 'CUSTOMER') {
  const cleanName = (name || '').trim();
  const isCustomer = (role || '').toUpperCase() === 'CUSTOMER';
  const namePart = cleanName || (isCustomer ? 'Customer' : 'Admin');
  return `${namePart}@${randomInt(0, 1_000_000).toString().padStart(6, '0')}`;
}

async function updatePasswords() {
  const confirmed =
    process.env.CONFIRM_RESET_ALL_PASSWORDS === 'true' ||
    process.argv.includes('--yes');
  if (!confirmed) {
    console.error(
      'Refusing to reset every password. Re-run with CONFIRM_RESET_ALL_PASSWORDS=true or --yes.',
    );
    process.exit(1);
  }

  await mongoose.connect(
    process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental',
  );
  const db = mongoose.connection.db;
  const users = await db.collection('users').find({}).toArray();

  console.log(`Updating passwords for ${users.length} users...`);
  const updatedList = [];

  for (const u of users) {
    const rawPass = generateTempPassword(u.name, u.role);
    const passwordHash = await bcrypt.hash(rawPass, 10);
    await db
      .collection('users')
      .updateOne({ _id: u._id }, { $set: { passwordHash } });
    updatedList.push({
      email: u.email,
      name: u.name,
      phone: u.phone || 'N/A',
      role: u.role || 'STAFF',
      companyId: u.companyId,
      newPassword: rawPass,
    });
  }

  console.table(updatedList);
  console.log(
    'Store these one-time passwords securely and distribute them privately.',
  );
  await mongoose.disconnect();
}

updatePasswords().catch((err) => {
  console.error('Error resetting passwords:', err);
  process.exit(1);
});
