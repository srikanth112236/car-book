const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

async function testStepByStep() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
  const db = mongoose.connection.db;

  const user = {
    companyId: 'comp_srikanth_mtvfvgs8',
    sub: '6aa29333b2610c5e4f2d5386',
    role: 'TENANT_ADMIN',
  };
  const id = '6aa2a79acb83d50f353ec488';

  const lead = await db.collection('leads').findOne({ _id: new mongoose.Types.ObjectId(id) });
  console.log('Lead:', lead.name, lead.phone, lead.email);

  // Check customerNumber counter
  const counterCol = db.collection('counters');
  const seqDoc = await counterCol.findOneAndUpdate(
    { _id: 'customer:' + user.companyId },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  );
  const seq = seqDoc?.seq ?? 1;
  const customerNumber = 'CU-' + String(seq).padStart(6, '0');
  console.log('CustomerNumber:', customerNumber);

  try {
    const c = {
      companyId: user.companyId,
      customerNumber,
      name: lead.name,
      phone: lead.phone,
      email: lead.email,
      referralCode: 'REF-' + customerNumber,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const cRes = await db.collection('customers').insertOne(c);
    console.log('Customer inserted:', cRes.insertedId);
    // Delete test customer
    await db.collection('customers').deleteOne({ _id: cRes.insertedId });
  } catch (err) {
    console.error('CUSTOMERS ERROR:', err);
  }

  try {
    const cleanPhone = lead.phone ? lead.phone.trim() : '';
    const email = lead.email && lead.email.trim() ? lead.email.trim().toLowerCase() : cleanPhone.replace(/\D/g, '') + '@customer.local';
    const tempPassword = 'Tmp-' + Date.now().toString(36);
    const passwordHash = await bcrypt.hash(tempPassword, 10);

    console.log('Users updateOne with upsert: phone=', cleanPhone, 'email=', email);
    const uRes = await db.collection('users').updateOne(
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
      { upsert: true },
    );
    console.log('Users updated:', uRes);
  } catch (err) {
    console.error('USERS ERROR RAW:', err.message, err.stack);
  }

  await mongoose.disconnect();
}
testStepByStep().catch(console.error);
