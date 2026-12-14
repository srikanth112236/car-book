require('dotenv').config();
const mongoose = require('mongoose');

/**
 * Repairs legacy demo staff assignments whose roleIds point at role
 * documents that no longer exist. Without this, fleet/accountant/booking
 * staff authenticate successfully but receive an empty permission set.
 *
 * Usage:
 *   node scripts/repair-demo-role-assignments.js [companyId]
 */
const RULES = [
  { match: /^sales1@/i, role: 'Sales Executive' },
  { match: /^fleet\.manager@/i, role: 'Fleet Manager' },
  { match: /^booking\.agent@/i, role: 'Booking Agent' },
  { match: /^accountant@/i, role: 'Accountant' },
  { match: /^dispatch@/i, role: 'Fleet Manager' },
  { match: /^branch\.manager@/i, role: 'Admin' },
  { match: /^driver\d+@/i, role: 'Driver' },
];

async function repair() {
  const companyId =
    process.argv[2] || process.env.SEED_COMPANY_ID || 'comp_demo_seed01';
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
  const db = mongoose.connection.db;

  const roles = await db.collection('roles').find({ companyId }).toArray();
  const byName = new Map(roles.map((role) => [role.name, String(role._id)]));
  const users = await db.collection('users').find({ companyId }).toArray();

  let repaired = 0;
  let skipped = 0;
  for (const user of users) {
    const rule = RULES.find((item) => item.match.test(user.email || ''));
    if (!rule) continue;
    const roleId = byName.get(rule.role);
    if (!roleId) {
      console.warn(`Role "${rule.role}" not found for ${user.email}`);
      skipped += 1;
      continue;
    }
    const current = (user.roleIds || []).map(String);
    if (current.length === 1 && current[0] === roleId) continue;
    await db.collection('users').updateOne(
      { _id: user._id },
      { $set: { roleIds: [roleId], updatedAt: new Date() } },
    );
    repaired += 1;
    console.log(`Repaired ${user.email} -> ${rule.role}`);
  }

  console.log(`Done. repaired=${repaired} skipped=${skipped} company=${companyId}`);
  await mongoose.disconnect();
}

repair().catch((error) => {
  console.error('Role assignment repair failed:', error);
  process.exit(1);
});
