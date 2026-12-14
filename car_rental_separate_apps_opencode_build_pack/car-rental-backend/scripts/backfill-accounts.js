/* eslint-disable no-console */
/**
 * Idempotent Account backfill. Run once after deploying the accounts module.
 * Existing workspaces are grouped by their admin user; one account can own
 * multiple workspaces.
 */
const mongoose = require('mongoose');

const apply = process.argv.includes('--apply');

async function main() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const tenants = await db.collection('tenants').find({ status: { $ne: 'deleted' } }).toArray();
  let accounts = 0;
  let workspaces = 0;
  let membershipsUpdated = 0;

  for (const tenant of tenants) {
    if (!tenant.adminUserId) continue;
    const accountId = tenant.accountId || `acct_${tenant.adminUserId}`;
    if (apply) {
      await db.collection('accounts').updateOne(
        { accountId },
        {
          $setOnInsert: {
            accountId,
            ownerUserId: String(tenant.adminUserId),
            name: tenant.name || 'Account',
            billingEmail: tenant.adminEmail,
            status: 'active',
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        },
        { upsert: true },
      );
      await db.collection('tenants').updateOne({ _id: tenant._id }, { $set: { accountId } });
      // Every member of the workspace belongs to the same account, not only the admin.
      const result = await db.collection('workspacememberships').updateMany(
        { companyId: tenant.companyId },
        { $set: { accountId } },
      );
      membershipsUpdated += result.modifiedCount || 0;
    }
    accounts += 1;
    workspaces += 1;
  }

  const missingTenants = await db.collection('tenants').countDocuments({ status: { $ne: 'deleted' }, accountId: { $exists: false } });
  const missingMemberships = await db.collection('workspacememberships').countDocuments({ accountId: { $exists: false } });
  console.log(
    `${apply ? 'Backfilled' : 'Would backfill'} ${workspaces} workspace(s) into ${accounts} owner account(s); ` +
      `memberships updated: ${membershipsUpdated}. Remaining without accountId: tenants ${missingTenants}, memberships ${missingMemberships}. ` +
      `${apply ? '' : 'Re-run with --apply to write.'}`,
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
