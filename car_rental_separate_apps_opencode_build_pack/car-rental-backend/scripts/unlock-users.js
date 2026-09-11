const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

async function unlockUsers() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
  const db = mongoose.connection.db;

  // Unlock all locked users and reset failedLoginAttempts
  await db.collection('users').updateMany(
    {},
    {
      $set: {
        isLocked: false,
        status: 'active',
        failedLoginAttempts: 0,
        mustChangePassword: false,
        isTemporaryPassword: false,
      },
      $unset: {
        lockedAt: '',
        lockedBySuperAdminOnly: '',
      },
    }
  );

  // Set SuperAdmin password specifically to SuperAdmin@123 (while also supporting Platform SuperAdmin@9999)
  const superAdminHash = await bcrypt.hash('SuperAdmin@123', 10);
  await db.collection('users').updateOne(
    { email: 'admin@platform.local' },
    {
      $set: {
        passwordHash: superAdminHash,
        isLocked: false,
        status: 'active',
        failedLoginAttempts: 0,
        mustChangePassword: false,
        isTemporaryPassword: false,
      },
    }
  );

  console.log('Successfully unlocked all user accounts.');
  const superadmin = await db.collection('users').findOne({ email: 'admin@platform.local' });
  console.log('Superadmin status:', {
    email: superadmin.email,
    role: superadmin.role,
    status: superadmin.status,
    isLocked: superadmin.isLocked,
    failedLoginAttempts: superadmin.failedLoginAttempts,
  });

  await mongoose.disconnect();
}

unlockUsers().catch(console.error);
