const mongoose = require('mongoose');

const LOCAL_URI = 'mongodb://127.0.0.1:27017/car-rental';
const ATLAS_URI = process.env.ATLAS_URI || process.env.MONGODB_URI;
if (!ATLAS_URI) {
  console.error('Set ATLAS_URI (or MONGODB_URI) before running this script.');
  process.exit(1);
}

async function migrate() {
  console.log('--- Database Migration & Synchronization Script ---');
  
  let localConn = null;
  let localDbExists = false;
  
  try {
    console.log('Connecting to Local MongoDB:', LOCAL_URI);
    localConn = await mongoose.createConnection(LOCAL_URI).asPromise();
    console.log('Connected to Local MongoDB successfully.');
    localDbExists = true;
  } catch (err) {
    console.log('Local MongoDB not accessible or empty:', err.message);
  }

  console.log('\nConnecting to Target MongoDB Atlas:', ATLAS_URI);
  const atlasConn = await mongoose.createConnection(ATLAS_URI).asPromise();
  console.log('Connected to MongoDB Atlas successfully.');

  if (localDbExists && localConn) {
    const localDb = localConn.db;
    const collections = await localDb.listCollections().toArray();
    console.log(`Found ${collections.length} collections in local MongoDB.`);
    
    for (const col of collections) {
      const colName = col.name;
      if (colName.startsWith('system.')) continue;
      
      const docs = await localDb.collection(colName).find({}).toArray();
      console.log(`Migrating collection '${colName}' (${docs.length} documents)...`);
      if (docs.length > 0) {
        const targetCol = atlasConn.db.collection(colName);
        // Clean existing docs in target collection if needed or upsert
        for (const doc of docs) {
          await targetCol.replaceOne({ _id: doc._id }, doc, { upsert: true });
        }
        console.log(`Successfully migrated ${docs.length} documents to collection '${colName}' on Atlas.`);
      }
    }
    await localConn.close();
  }

  await atlasConn.close();
  console.log('\nMigration complete.');
}

migrate().catch(console.error);
