#!/usr/bin/env node
/**
 * Backfill field-level encryption for Aadhaar/PAN/bank fields.
 *
 * Safe to re-run: values already carrying enc:v1: are skipped.
 * Requires a prior `npm run build` so the compiled crypto helper is available.
 *
 * Usage: node scripts/encrypt-sensitive-fields.js
 */
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');
const {
  encryptValue,
  encryptObjectFields,
  isEncryptedValue,
} = require('../dist/common/security/field-encryption');

function mongoUri() {
  let uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
  if (fs.existsSync('.env')) {
    const line = fs.readFileSync('.env', 'utf8').split('\n').map((l) => l.trim())
      .find((l) => l.startsWith('MONGODB_URI='));
    if (line) uri = line.slice('MONGODB_URI='.length).trim();
  }
  return uri;
}

const TOP_LEVEL = {
  drivers: ['aadhaarNumber', 'bankAccountNumber', 'ifscCode'],
};
const OBJECT_FIELDS = {
  customers: ['savedKyc'],
  bookings: ['kycDocuments'],
  customersubscriptions: ['kycDocuments'],
};

function changed(a, b) {
  return JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
}

(async () => {
  const uri = mongoUri();
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const summary = {};

  for (const [collection, fields] of Object.entries(TOP_LEVEL)) {
    let scanned = 0;
    let updated = 0;
    const cursor = db.collection(collection).find({});
    let ops = [];
    for await (const doc of cursor) {
      scanned += 1;
      const $set = {};
      for (const field of fields) {
        const value = doc[field];
        if (typeof value === 'string' && value && !isEncryptedValue(value)) {
          $set[field] = encryptValue(value);
        }
      }
      if (Object.keys($set).length) {
        ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set } } });
      }
      if (ops.length >= 200) {
        const result = await db.collection(collection).bulkWrite(ops, { ordered: false });
        updated += result.modifiedCount ?? 0;
        ops = [];
      }
    }
    if (ops.length) {
      const result = await db.collection(collection).bulkWrite(ops, { ordered: false });
      updated += result.modifiedCount ?? 0;
    }
    summary[collection] = { scanned, updated };
  }

  for (const [collection, fields] of Object.entries(OBJECT_FIELDS)) {
    let scanned = 0;
    let updated = 0;
    const cursor = db.collection(collection).find({});
    let ops = [];
    for await (const doc of cursor) {
      scanned += 1;
      const $set = {};
      for (const field of fields) {
        const value = doc[field];
        if (!value || typeof value !== 'object') continue;
        const next = encryptObjectFields(value);
        if (changed(value, next)) $set[field] = next;
      }
      if (Object.keys($set).length) {
        ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set } } });
      }
      if (ops.length >= 200) {
        const result = await db.collection(collection).bulkWrite(ops, { ordered: false });
        updated += result.modifiedCount ?? 0;
        ops = [];
      }
    }
    if (ops.length) {
      const result = await db.collection(collection).bulkWrite(ops, { ordered: false });
      updated += result.modifiedCount ?? 0;
    }
    summary[collection] = { scanned, updated };
  }

  // Plaintext verification for the known sensitive locations.
  const checks = [
    { collection: 'drivers', query: { aadhaarNumber: { $exists: true, $not: /^enc:v1:/ } } },
    { collection: 'drivers', query: { bankAccountNumber: { $exists: true, $not: /^enc:v1:/ } } },
    { collection: 'drivers', query: { ifscCode: { $exists: true, $not: /^enc:v1:/ } } },
    { collection: 'customers', query: { 'savedKyc.aadhaarNumber': { $exists: true, $not: /^enc:v1:/ } } },
    { collection: 'customers', query: { 'savedKyc.panNumber': { $exists: true, $not: /^enc:v1:/ } } },
    { collection: 'bookings', query: { 'kycDocuments.aadhaarNumber': { $exists: true, $not: /^enc:v1:/ } } },
    { collection: 'bookings', query: { 'kycDocuments.panNumber': { $exists: true, $not: /^enc:v1:/ } } },
    { collection: 'customersubscriptions', query: { 'kycDocuments.aadhaarNumber': { $exists: true, $not: /^enc:v1:/ } } },
  ];
  const remaining = {};
  let plaintext = 0;
  for (const check of checks) {
    const count = await db.collection(check.collection).countDocuments(check.query);
    const key = `${check.collection}:${Object.keys(check.query)[0]}`;
    remaining[key] = count;
    plaintext += count;
  }

  console.log(JSON.stringify({ summary, remainingPlaintext: remaining, plaintextTotal: plaintext }, null, 2));
  await mongoose.disconnect();
  if (plaintext > 0) process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
