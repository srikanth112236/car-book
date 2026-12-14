require('dotenv').config();
const mongoose = require('mongoose');

/**
 * Unlocks accounts that were locked by failed login attempts.
 * It never resets passwords or clears must-change-password flags.
 * Accounts suspended explicitly by a SuperAdmin are left untouched.
 */
async function unlockUsers() {
  await mongoose.connect(
    process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental',
  );
  const db = mongoose.connection.db;

  const result = await db.collection('users').updateMany(
    { isLocked: true, lockedBySuperAdminOnly: { $ne: true } },
    {
      $set: {
        isLocked: false,
        status: 'active',
        failedLoginAttempts: 0,
      },
      $unset: {
        lockedAt: '',
        lockedBySuperAdminOnly: '',
      },
    },
  );

  console.log(`Successfully unlocked ${result.modifiedCount} user account(s).`);
  console.log(
    'Passwords were not changed. Accounts suspended by a SuperAdmin were skipped.',
  );

  await mongoose.disconnect();
}

unlockUsers().catch((err) => {
  console.error('Error unlocking users:', err);
  process.exit(1);
});
