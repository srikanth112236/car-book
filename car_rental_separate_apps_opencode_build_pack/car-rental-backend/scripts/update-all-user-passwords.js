const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

function generateDefaultPassword(name, phone, role = 'CUSTOMER') {
  const cleanName = (name || '').trim();
  const digits = (phone || '').replace(/\D/g, '');
  const last4 = digits.length >= 4 ? digits.slice(-4) : '1234';
  const isCustomer = (role || '').toUpperCase() === 'CUSTOMER';
  let namePart = cleanName;
  if (!namePart) {
    namePart = isCustomer ? 'Customer' : 'Admin';
  }
  return `${namePart}@${last4}`;
}

async function updatePasswords() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
  const db = mongoose.connection.db;
  const users = await db.collection('users').find({}).toArray();

  console.log(`Updating passwords for ${users.length} users...`);
  const updatedList = [];

  for (const u of users) {
    const rawPass = generateDefaultPassword(u.name, u.phone, u.role);
    const passwordHash = await bcrypt.hash(rawPass, 10);
    await db.collection('users').updateOne(
      { _id: u._id },
      { $set: { passwordHash } }
    );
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
  await mongoose.disconnect();
}

updatePasswords().catch(console.error);
