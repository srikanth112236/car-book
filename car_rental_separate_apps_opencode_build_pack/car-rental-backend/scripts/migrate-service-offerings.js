/**
 * Backfill tenant service offerings (P1) from existing CompanySettings.
 *
 * For every tenant this creates the 10 built-in offering rows in
 * `serviceofferings`:
 *   - enabled models come from `settings.rentalModels`; tenants with no saved
 *     models were unrestricted before P1, so they keep all 10 enabled
 *   - vehicle classes come from the model recommendation narrowed to
 *     `settings.enabledAssetClasses`
 *   - trip types and rate/pricing defaults come from the built-in taxonomy
 *
 * Safe and idempotent: existing rows are never modified or overwritten.
 *
 * Run from car-rental-backend:
 *   node scripts/migrate-service-offerings.js            # dry run (default)
 *   node scripts/migrate-service-offerings.js --apply    # write missing rows
 * Optional: COMPANY_ID=comp_x node scripts/migrate-service-offerings.js
 */
require('dotenv').config();
require('ts-node/register/transpile-only');
const mongoose = require('mongoose');
const { RENTAL_MODELS } = require('../src/catalog/taxonomy');
const {
  defaultEnabledModels,
  defaultOfferingAssetClasses,
  defaultOfferingDefaults,
  defaultTripTypesForOffering,
} = require('../src/catalog/offering-defaults');

const CREATED_BY = 'migration:service-offerings';

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  const companyId = process.env.COMPANY_ID ? String(process.env.COMPANY_ID).trim() : null;

  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
  try {
    const db = mongoose.connection.db;
    const tenantFilter = companyId ? { companyId } : {};
    const tenants = await db
      .collection('tenants')
      .find(tenantFilter)
      .project({ companyId: 1, name: 1 })
      .toArray();

    console.log(`${apply ? 'APPLY' : 'DRY RUN'}: ${tenants.length} tenant(s) considered${companyId ? ` (COMPANY_ID=${companyId})` : ''}.`);

    const now = new Date();
    let totalCreated = 0;
    let totalKept = 0;
    let tenantsTouched = 0;

    for (const tenant of tenants) {
      const tenantCompanyId = String(tenant.companyId || '').trim();
      if (!tenantCompanyId) continue;
      const settings = await db.collection('companysettings').findOne({ companyId: tenantCompanyId });
      if (!settings) {
        console.log(`- ${tenantCompanyId} (${tenant.name || 'unnamed'}): skipped, no company settings`);
        continue;
      }

      const existing = await db
        .collection('serviceofferings')
        .find({ companyId: tenantCompanyId })
        .project({ rentalModel: 1 })
        .toArray();
      const existingModels = new Set(existing.map((row) => String(row.rentalModel)));
      const enabledModels = defaultEnabledModels(settings.rentalModels);

      const toCreate = [];
      let kept = 0;
      RENTAL_MODELS.forEach((model, index) => {
        if (existingModels.has(model.code)) {
          kept += 1;
          return;
        }
        toCreate.push({
          companyId: tenantCompanyId,
          rentalModel: model.code,
          label: model.label,
          mode: model.mode,
          enabled: enabledModels.includes(model.code),
          branchIds: [],
          assetClasses: defaultOfferingAssetClasses(model.code, settings.enabledAssetClasses),
          tripTypes: defaultTripTypesForOffering(model.code),
          defaults: defaultOfferingDefaults(model.code),
          customFields: [],
          sortOrder: index,
          createdBy: CREATED_BY,
          updatedBy: CREATED_BY,
          createdAt: now,
          updatedAt: now,
        });
      });

      console.log(
        `- ${tenantCompanyId} (${tenant.name || 'unnamed'}): ` +
          `enabled ${enabledModels.length}/${RENTAL_MODELS.length} [${enabledModels.join(', ')}]; ` +
          `create ${toCreate.length}, keep ${kept}`,
      );

      if (apply && toCreate.length) {
        for (const doc of toCreate) {
          const { companyId: cid, rentalModel, ...insertFields } = doc;
          // $setOnInsert only: an existing row (created concurrently) is never overwritten.
          await db.collection('serviceofferings').updateOne(
            { companyId: cid, rentalModel },
            { $setOnInsert: insertFields },
            { upsert: true },
          );
        }
      }

      totalCreated += toCreate.length;
      totalKept += kept;
      tenantsTouched += 1;
    }

    console.log(
      `${apply ? 'Applied' : 'Would create'}: ${totalCreated} offering row(s) across ${tenantsTouched} tenant(s); ` +
        `${totalKept} existing row(s) left untouched.`,
    );
    if (!apply) {
      console.log('Dry run only. Re-run with --apply to write.');
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
