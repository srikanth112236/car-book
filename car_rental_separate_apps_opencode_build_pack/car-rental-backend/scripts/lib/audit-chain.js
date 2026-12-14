const crypto = require('crypto');

function canonicalAudit(entry, previousHash) {
  return JSON.stringify({
    companyId: entry.companyId,
    branchId: entry.branchId,
    actorId: entry.actorId,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    before: entry.before,
    after: entry.after,
    at: new Date(entry.at).toISOString(),
    previousHash: previousHash || null,
  });
}

function auditHash(entry, previousHash) {
  return crypto.createHash('sha256').update(canonicalAudit(entry, previousHash)).digest('hex');
}

async function appendAuditLog(db, entry) {
  const latest = await db
    .collection('auditlogs')
    .findOne({ companyId: entry.companyId, hash: { $exists: true } }, { sort: { createdAt: -1, _id: -1 } });
  const previousHash = latest?.hash || null;
  const at = entry.at || new Date();
  const row = {
    companyId: entry.companyId,
    actorId: entry.actorId ?? null,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ? String(entry.entityId) : undefined,
    before: entry.before,
    after: entry.after,
    at,
    createdAt: at,
    previousHash,
  };
  if (entry.branchId) row.branchId = entry.branchId;
  row.hash = auditHash(row, previousHash);
  await db.collection('auditlogs').insertOne(row);
  return row;
}

function verifyAuditChain(rows) {
  let previousHash = rows.length ? rows[0].previousHash || null : null;
  let checked = 0;
  for (const row of rows) {
    const expected = auditHash(row, row.previousHash || null);
    if (row.hash !== expected) {
      return { valid: false, checked, brokenAt: String(row._id), reason: 'content-hash' };
    }
    if (checked > 0 && (row.previousHash || null) !== previousHash) {
      return { valid: false, checked, brokenAt: String(row._id), reason: 'chain-link' };
    }
    previousHash = row.hash;
    checked += 1;
  }
  return { valid: true, checked };
}

module.exports = { auditHash, appendAuditLog, verifyAuditChain };
