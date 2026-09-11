const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';

async function clearDbAndSeedSuperAdmin() {
  console.log(`Connecting to MongoDB at ${MONGODB_URI}...`);
  await mongoose.connect(MONGODB_URI);
  console.log('Connected to MongoDB successfully.');

  const db = mongoose.connection.db;
  const collections = await db.listCollections().toArray();

  console.log(`Found ${collections.length} collections. Clearing all collections...`);
  for (const collection of collections) {
    const colName = collection.name;
    if (!colName.startsWith('system.')) {
      await db.collection(colName).deleteMany({});
      console.log(` - Cleared collection: ${colName}`);
    }
  }

  // 1. Create Admin Role
  const rolesCollection = db.collection('roles');
  const adminRoleId = new mongoose.Types.ObjectId();
  await rolesCollection.insertOne({
    _id: adminRoleId,
    companyId: 'company_default',
    name: 'Admin',
    description: 'Full Administrator Access',
    permissions: ['*'],
    isSystem: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  console.log('Created default Admin role.');

  // 2. Seed Platform SuperAdmin User ONLY
  const usersCollection = db.collection('users');
  const superAdminPasswordHash = await bcrypt.hash('SuperAdmin@123', 10);
  await usersCollection.insertOne({
    _id: new mongoose.Types.ObjectId(),
    companyId: 'platform_global',
    name: 'Platform SuperAdmin',
    email: 'admin@platform.local',
    phone: '+91 99999 99999',
    passwordHash: superAdminPasswordHash,
    status: 'active',
    role: 'SUPERADMIN',
    isPlatformSuperAdmin: true,
    allBranches: true,
    branchIds: [],
    roleIds: [],
    tokenVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  console.log('Seeded Platform SuperAdmin (admin@platform.local).');

  console.log('\n==================================================');
  console.log('DATABASE CLEARED AND SEEDED SUCCESSFULLY!');
  console.log('ONLY Platform SuperAdmin credentials remain.');
  console.log('==================================================\n');

  await mongoose.disconnect();
  process.exit(0);
}

clearDbAndSeedSuperAdmin().catch((err) => {
  console.error('Error clearing database:', err);
  process.exit(1);
});
