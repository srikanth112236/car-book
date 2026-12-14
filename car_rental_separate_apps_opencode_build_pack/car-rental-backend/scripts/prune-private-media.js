require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { BlobServiceClient, StorageSharedKeyCredential } = require('@azure/storage-blob');

/**
 * Private media retention helper.
 *
 * Dry-run:  node scripts/prune-private-media.js
 * Apply:    node scripts/prune-private-media.js --apply
 *
 * Retention is controlled by MEDIA_RETENTION_DAYS (default 365).
 * - STORAGE_PROVIDER=azure: scans the `private/` prefix in the configured
 *   Azure Blob container and deletes blobs older than the cutoff.
 * - STORAGE_PROVIDER=local (development): scans UPLOAD_DIR/private.
 * Public/legacy uploads are untouched. Run dry-run first, keep database
 * backups and complete legal-hold review before using --apply.
 */
const DAYS = Number(process.env.MEDIA_RETENTION_DAYS || 365);
const APPLY = process.argv.includes('--apply');
const cutoff = Date.now() - DAYS * 24 * 3600 * 1000;
const provider = String(process.env.STORAGE_PROVIDER || 'local').toLowerCase();

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

async function pruneLocal() {
  const root = path.join(process.cwd(), process.env.UPLOAD_DIR || './uploads', 'private');
  const files = walk(root).filter((file) => !file.replace(/\\/g, '/').includes('/private/contract/'));
  const expired = files.filter((file) => fs.statSync(file).mtimeMs < cutoff);
  console.log(`Retention: ${DAYS} days`);
  console.log(`Private files: ${files.length}`);
  console.log(`Expired candidates: ${expired.length}`);

  for (const file of expired) {
    const relative = path.relative(process.cwd(), file);
    if (APPLY) {
      fs.unlinkSync(file);
      console.log(`deleted ${relative}`);
    } else {
      console.log(`would delete ${relative}`);
    }
  }
}

function azureContainer() {
  const connectionString = String(process.env.AZURE_STORAGE_CONNECTION_STRING || '').trim();
  const accountName = String(process.env.AZURE_STORAGE_ACCOUNT_NAME || '').trim();
  const accountKey = String(process.env.AZURE_STORAGE_ACCOUNT_KEY || '').trim();
  const containerName = String(process.env.AZURE_STORAGE_CONTAINER || 'car-rental-media').trim();

  let service;
  if (connectionString) {
    service = BlobServiceClient.fromConnectionString(connectionString);
  } else if (accountName && accountKey) {
    service = new BlobServiceClient(
      `https://${accountName}.blob.core.windows.net`,
      new StorageSharedKeyCredential(accountName, accountKey),
    );
  } else {
    throw new Error(
      'Azure Blob Storage is not configured: set AZURE_STORAGE_CONNECTION_STRING or AZURE_STORAGE_ACCOUNT_NAME + AZURE_STORAGE_ACCOUNT_KEY',
    );
  }
  return service.getContainerClient(containerName);
}

async function pruneAzure() {
  const container = azureContainer();
  const expired = [];
  let total = 0;

  for await (const blob of container.listBlobsFlat({ prefix: 'private/' })) {
    // Contract archives are legal records; do not apply the generic media
    // retention window. They require an explicit legal-hold/retention policy.
    if (blob.name.startsWith('private/contract/')) continue;
    total += 1;
    const modified = blob.properties.lastModified
      ? new Date(blob.properties.lastModified).getTime()
      : null;
    if (modified !== null && modified < cutoff) expired.push(blob.name);
  }

  console.log(`Retention: ${DAYS} days`);
  console.log(`Private blobs: ${total}`);
  console.log(`Expired candidates: ${expired.length}`);

  for (const name of expired) {
    if (APPLY) {
      await container.getBlockBlobClient(name).deleteIfExists();
      console.log(`deleted ${name}`);
    } else {
      console.log(`would delete ${name}`);
    }
  }
}

(async () => {
  if (provider === 'azure') {
    await pruneAzure();
  } else if (provider === 'local') {
    await pruneLocal();
  } else {
    throw new Error(`Unsupported STORAGE_PROVIDER '${provider}'`);
  }
  if (!APPLY) console.log('Dry-run only. Re-run with --apply after review.');
})().catch((error) => {
  console.error(`prune-private-media failed: ${error.message}`);
  process.exitCode = 1;
});
