const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

let isReplicaSetCached = null;

async function isReplicaSet(conn) {
  if (isReplicaSetCached !== null) return isReplicaSetCached;
  try {
    const admin = conn.db.admin();
    const res = await admin.command({ hello: 1 }).catch(() => admin.command({ isMaster: 1 }));
    isReplicaSetCached = Boolean(res.setName || res.msg === 'isdbgrid');
  } catch {
    isReplicaSetCached = false;
  }
  return isReplicaSetCached;
}

async function runInTransaction(conn, fn) {
  const supportsTx = await isReplicaSet(conn);
  if (!supportsTx) {
    return fn(undefined);
  }

  const session = await conn.startSession();
  session.startTransaction();
  try {
    const res = await fn(session);
    await session.commitTransaction();
    return res;
  } catch (err) {
    try {
      await session.abortTransaction();
    } catch {}
    if (err?.code === 20 || /Transaction numbers are only allowed/i.test(err?.message)) {
      isReplicaSetCached = false;
      return fn(undefined);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

async function testConvert() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
  const conn = mongoose.connection;
  const db = conn.db;

  const user = {
    companyId: 'comp_srikanth_mtvfvgs8',
    sub: '6aa29333b2610c5e4f2d5386',
    role: 'TENANT_ADMIN',
    allBranches: true,
    branchIds: [],
  };
  const id = '6aa2a79acb83d50f353ec488';

  const result = await runInTransaction(conn, async (session) => {
    const lead = await db.collection('leads').findOne({ _id: new mongoose.Types.ObjectId(id) }, session ? { session } : {});
    console.log('Found lead:', lead.name, lead.companyId);

    // Step: check counters
    const counterCol = db.collection('counters');
    const seqDoc = await counterCol.findOneAndUpdate(
      { _id: 'customer:' + user.companyId },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    );
    const seq = seqDoc?.seq ?? 1;
    const customerNumber = 'CU-' + String(seq).padStart(6, '0');
    console.log('Generated customerNumber:', customerNumber);

    const customer = {
      companyId: user.companyId,
      customerNumber,
      name: lead.name,
      phone: lead.phone,
      email: lead.email,
      referralCode: 'REF-' + customerNumber,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const cRes = await db.collection('customers').insertOne(customer, session ? { session } : {});
    console.log('Inserted customer _id:', cRes.insertedId);

    // Update lead
    await db.collection('leads').updateOne(
      { _id: new mongoose.Types.ObjectId(id) },
      { $set: { customerId: String(cRes.insertedId), status: 'Confirmed' } },
      session ? { session } : {},
    );

    const cleanPhone = lead.phone ? lead.phone.trim() : '';
    const email = lead.email && lead.email.trim() ? lead.email.trim().toLowerCase() : cleanPhone.replace(/\D/g, '') + '@customer.local';
    const tempPassword = 'Tmp-' + Date.now().toString(36);
    const passwordHash = await bcrypt.hash(tempPassword, 10);

    await db.collection('users').updateOne(
      { companyId: user.companyId, $or: [{ phone: cleanPhone }, { email }] },
      {
        $setOnInsert: {
          companyId: user.companyId,
          name: lead.name,
          email,
          phone: cleanPhone,
          passwordHash,
          role: 'CUSTOMER',
          status: 'active',
          allBranches: true,
          mustChangePassword: true,
        },
      },
      { upsert: true, ...(session ? { session } : {}) },
    );

    return customer;
  });

  console.log('[CONVERT TEST SUCCESSFUL]:', result);

  // Revert test changes on lead 6aa2a79acb83d50f353ec488 so the user can test the live UI!
  await db.collection('leads').updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    { $unset: { customerId: '' }, $set: { status: 'New' } },
  );
  await db.collection('customers').deleteOne({ customerNumber: result.customerNumber });
  await db.collection('counters').updateOne(
    { _id: 'customer:' + user.companyId },
    { $inc: { seq: -1 } },
  );
  console.log('[CLEANED UP] Reverted test customer and reset lead to New.');

  await mongoose.disconnect();
}

testConvert().catch(console.error);
