/* eslint-disable no-console */
/**
 * One-way media migration: local uploads -> Azure Blob.
 * Idempotent: existing blobs are skipped by the SDK/409 response.
 *
 * Usage:
 *   AZURE_STORAGE_CONNECTION_STRING=... AZURE_STORAGE_CONTAINER=car-rental-media \
 *   UPLOAD_DIR=./uploads node scripts/migrate-media-to-azure.js
 */
const fs = require('fs');
const path = require('path');
const { BlobServiceClient } = require('@azure/storage-blob');

const MIME = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
};

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

async function main() {
  const connectionString = process.env.AZURE_STORAGE_CONNECTION_STRING || '';
  const containerName = process.env.AZURE_STORAGE_CONTAINER || 'car-rental-media';
  const root = path.resolve(process.env.UPLOAD_DIR || './uploads');
  if (!connectionString.trim()) throw new Error('AZURE_STORAGE_CONNECTION_STRING is required');
  if (!fs.existsSync(root)) throw new Error(`Upload directory not found: ${root}`);

  const service = BlobServiceClient.fromConnectionString(connectionString);
  const container = service.getContainerClient(containerName);
  await container.createIfNotExists({ access: 'private' });

  let uploaded = 0;
  let skipped = 0;
  let failed = 0;
  const files = walk(root);
  for (const file of files) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const blob = container.getBlockBlobClient(rel);
    const contentType = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    try {
      const exists = await blob.exists();
      if (exists) {
        skipped++;
        continue;
      }
      await blob.uploadFile(file, { blobHTTPHeaders: { blobContentType: contentType } });
      uploaded++;
      console.log(`uploaded ${rel}`);
    } catch (err) {
      failed++;
      console.error(`failed ${rel}: ${err.message}`);
    }
  }
  console.log(`media migration complete: uploaded=${uploaded} skipped=${skipped} failed=${failed} total=${files.length}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
