#!/usr/bin/env node
/**
 * MongoDB backup helper.
 *
 * Usage:
 *   MONGODB_URI="mongodb+srv://..." BACKUP_DIR=./backups node scripts/backup-mongo.js
 *
 * Requires `mongodump` (MongoDB Database Tools) on PATH.
 * Restore:
 *   mongorestore --uri "$MONGODB_URI" --gzip --archive=backups/<file>.archive.gz
 */
require('dotenv').config();
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { resolveMongoTool } = require('./lib/mongo-tools');

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error('MONGODB_URI is required');
  process.exit(1);
}

const dir = process.env.BACKUP_DIR || path.resolve(process.cwd(), 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = path.join(dir, `car-rental-${stamp}.archive.gz`);

let mongodump;
try {
  mongodump = resolveMongoTool('mongodump');
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const args = [`--uri=${uri}`, `--archive=${out}`, '--gzip'];
const res = spawnSync(mongodump, args, { stdio: 'inherit' });

if (res.error) {
  console.error('mongodump failed:', res.error.message);
  process.exit(1);
}
if (res.status !== 0) process.exit(res.status || 1);

const size = fs.statSync(out).size;
console.log(`Backup written: ${out} (${(size / 1024 / 1024).toFixed(1)} MB)`);

// Retention: keep the newest 30 archives by default.
const keep = Number(process.env.BACKUP_RETENTION || 30);
const files = fs
  .readdirSync(dir)
  .filter((f) => f.startsWith('car-rental-') && f.endsWith('.archive.gz'))
  .sort()
  .reverse();
for (const old of files.slice(keep)) {
  fs.unlinkSync(path.join(dir, old));
  console.log(`Pruned old backup: ${old}`);
}
