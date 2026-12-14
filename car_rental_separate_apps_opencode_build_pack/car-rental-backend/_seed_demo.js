// Demo seed: company + TENANT_ADMIN + 4 branches + isolated leads/followups/
// customers/vehicles/packages/plans. Zero bookings/subscriptions/payments.
//
// IMPORTANT: branchId is stored as STRING (schema type), exactly as the app
// writes it from the UI. Storing ObjectId breaks every branch-filtered query
// (string-vs-ObjectId never matches) while "All" still works.
const fs = require("fs");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const env = fs.readFileSync(".env", "utf8");
const uri = env.split("\n").map(l => l.trim()).find(l => l.startsWith("MONGODB_URI=")).slice(12);

const COMP = "comp_demo_seed01";
const now = new Date();

const BRANCHES = [
  { name: "HSR Hub", code: "HSR", city: "Bengaluru" },
  { name: "Koramangala Hub", code: "KRM", city: "Bengaluru" },
  { name: "Pune Hub", code: "PUN", city: "Pune" },
  { name: "Hyderabad Hub", code: "HYD", city: "Hyderabad" },
];

const FIRST = ["Aarav","Vivaan","Aditya","Arjun","Sai","Reyansh","Krishna","Ishaan","Rohan","Kabir","Ananya","Diya","Aadhya","Myra","Sara","Ira","Priya","Neha","Pooja","Kavya"];
const LAST = ["Sharma","Verma","Iyer","Reddy","Nair","Gupta","Mehta","Das","Kulkarni","Joshi"];
const LEAD_STATUS = ["New","Contacted","Qualified","Quote Sent","Negotiation","Confirmed","Lost","Cancelled"];
const PRIORITY = ["low","medium","high","urgent"];
const GRADE = ["Hot","Warm","Cold"];
const SOURCE = ["Website","Referral","Walk-in","Google Ads","Phone"];
const VEH_CAT = ["Hatchback","Sedan","SUV","Luxury","Bike"];

const VEHICLES = [
  ["Maruti","Swift","Petrol","Manual","Hatchback",5],["Hyundai","Grand i10","Petrol","Manual","Hatchback",5],
  ["Honda","City","Petrol","Automatic","Sedan",5],["Hyundai","Verna","Diesel","Manual","Sedan",5],
  ["Hyundai","Creta","Diesel","Automatic","SUV",5],["Toyota","Innova Crysta","Diesel","Manual","SUV",7],
  ["Mahindra","XUV700","Diesel","Automatic","SUV",7],["Toyota","Fortuner","Diesel","Automatic","Luxury",7],
  ["Honda","Activa 6G","Petrol","Automatic","Bike",2],["Royal Enfield","Classic 350","Petrol","Manual","Bike",2],
  ["Tata","Tiago","Petrol","Manual","Hatchback",5],["Maruti","Baleno","Petrol","Automatic","Hatchback",5],
  ["Maruti","Ciaz","Petrol","Manual","Sedan",5],["Skoda","Slavia","Petrol","Automatic","Sedan",5],
  ["Kia","Seltos","Diesel","Automatic","SUV",5],["Mahindra","Thar","Diesel","Manual","SUV",5],
  ["BMW","3 Series","Petrol","Automatic","Luxury",5],["Bajaj","Pulsar N160","Petrol","Manual","Bike",2],
  ["TVS","Apache RTR","Petrol","Manual","Bike",2],["Tata","Nexon","Petrol","Automatic","SUV",5],
];
const REG_SERIES = { HSR: "KA-01", KRM: "KA-05", PUN: "MH-12", HYD: "TS-09" };

(async () => {
  await mongoose.connect(uri);
  const db = mongoose.connection.db;

  const hash = await bcrypt.hash("VedaOwner#2026!", 10);
  const adminIns = await db.collection("users").insertOne({
    companyId: COMP, name: "Demo Admin", email: "demo@gmail.com", phone: "+91 98765 00001",
    passwordHash: hash, role: "TENANT_ADMIN", roleIds: [], status: "active",
    allBranches: true, branchIds: [], activeBranchId: "all", tokenVersion: 1,
    mustChangePassword: false, isTemporaryPassword: false, isLocked: false,
    failedLoginAttempts: 0, isPlatformSuperAdmin: false,
    dpdpConsentGiven: true, dpdpConsentAt: now, createdAt: now, updatedAt: now,
  });

  await db.collection("tenants").insertOne({
    name: "Demo City Rentals", slug: "demo-city-rentals", companyId: COMP,
    adminEmail: "demo@gmail.com", adminUserId: String(adminIns.insertedId),
    status: "active", locationAccessMode: "multi", locationLimit: 10,
    trialFeePaid: true, onboardingCompleted: true, createdAt: now, updatedAt: now,
  });

  const branchIds = {};
  for (const b of BRANCHES) {
    const r = await db.collection("branches").insertOne({
      companyId: COMP, name: b.name, code: b.code, city: b.city,
      address: `${b.name}, ${b.city}`, active: true, status: "active", timezone: "Asia/Kolkata",
      createdAt: now, updatedAt: now,
    });
    branchIds[b.code] = String(r.insertedId); // STRING — matches schema + UI writes
  }

  let seq = 0;
  const phone = () => `+91 98${String(100000 + (seq++)).slice(0, 6)}`;
  let combo = 0;
  const person = () => {
    const f = FIRST[combo % FIRST.length], l = LAST[Math.floor(combo / FIRST.length) % LAST.length];
    combo++;
    return { f, l, name: `${f} ${l}` };
  };

  let leadTotal = 0, fuTotal = 0, custTotal = 0;

  for (const b of BRANCHES) {
    const bid = branchIds[b.code];

    for (let i = 0; i < 5; i++) {
      const p = person();
      await db.collection("customers").insertOne({
        companyId: COMP, branchId: bid,
        customerNumber: `CUST-${b.code}-${String(i + 1).padStart(3, "0")}`,
        name: p.name, phone: phone(),
        email: `${p.f.toLowerCase()}.${p.l.toLowerCase()}${b.code.toLowerCase()}@gmail.com`,
        city: b.city, status: "active", createdAt: now, updatedAt: now,
      });
      custTotal++;
    }

    for (let i = 0; i < 20; i++) {
      const p = person();
      const status = LEAD_STATUS[i % LEAD_STATUS.length];
      const open = !["Lost", "Cancelled"].includes(status);
      const lead = {
        companyId: COMP, branchId: bid,
        leadNumber: `LD-${b.code}-${String(i + 1).padStart(3, "0")}`,
        source: SOURCE[i % SOURCE.length], name: p.name, phone: phone(),
        email: `${p.f.toLowerCase()}.${p.l.toLowerCase()}.lead${i}${b.code.toLowerCase()}@gmail.com`,
        city: b.city, status,
        priority: PRIORITY[i % PRIORITY.length],
        scoreGrade: GRADE[i % GRADE.length],
        vehicleCategory: VEH_CAT[i % VEH_CAT.length],
        nextFollowUpAt: open ? new Date(Date.now() + ((i % 5) + 1) * 86400000) : null,
        createdAt: new Date(Date.now() - ((i % 10) + 1) * 86400000), updatedAt: now,
      };
      const lr = await db.collection("leads").insertOne(lead);
      leadTotal++;
      if (open && i % 2 === 0) {
        await db.collection("followups").insertOne({
          companyId: COMP, leadId: String(lr.insertedId),
          dueAt: lead.nextFollowUpAt, status: i % 4 === 0 ? "completed" : "pending",
          outcome: i % 4 === 0 ? "call-back" : undefined,
          notes: `Follow up with ${p.name} on ${status} lead`,
          createdAt: now, updatedAt: now,
        });
        fuTotal++;
      }
    }

    const idx = BRANCHES.indexOf(b);
    for (let k = 0; k < 5; k++) {
      const v = VEHICLES[idx * 5 + k];
      await db.collection("vehicles").insertOne({
        companyId: COMP, branchId: bid,
        registrationNumber: `${REG_SERIES[b.code]}-${b.code}-${1001 + idx * 5 + k}`,
        make: v[0], model: v[1], fuelType: v[2], transmission: v[3],
        categoryId: v[4], seats: v[5], year: 2022 + ((idx + k) % 3),
        color: ["White", "Silver", "Black", "Red", "Blue"][(idx + k) % 5],
        status: "Available", currentKm: 15000 + (idx * 5 + k) * 2500,
        featureIds: [], createdAt: now, updatedAt: now,
      });
    }

    const pkgs = [
      { name: `${b.name} City Tour`, vehicleCategory: "Sedan", tripType: "local", hours: 8, km: 80, basePrice: 2200, extraKmRate: 14, extraHourRate: 250, driverAllowance: 300 },
      { name: `${b.name} Airport Transfer`, vehicleCategory: "Sedan", tripType: "airport", hours: 4, km: 40, basePrice: 1200, extraKmRate: 15, extraHourRate: 300, driverAllowance: 200 },
      { name: `${b.name} Outstation`, vehicleCategory: "SUV", tripType: "outstation", hours: 12, km: 300, basePrice: 5500, extraKmRate: 16, extraHourRate: 350, driverAllowance: 500 },
    ];
    for (const p of pkgs) {
      await db.collection("rentalpackages").insertOne({
        companyId: COMP, branchId: bid, city: b.city, ...p, driverPerDay: 0, active: true,
        createdAt: now, updatedAt: now,
      });
    }
  }

  const plans = [
    { name: "Economy Commuter Smart Pass", code: "SUB-ECO-01", tier: "Economy", monthlyFee: 24999, includedKmPerMonth: 2000, allowedSwapsPerMonth: 1, extraKmChargeRate: 15, delayFeePerDay: 500, securityDeposit: 10000, eligibleVehicleClasses: ["Hatchback", "Sedan", "Bike"] },
    { name: "Executive Cruiser Mobility Plan", code: "SUB-EXEC-02", tier: "Executive", monthlyFee: 44999, includedKmPerMonth: 3000, allowedSwapsPerMonth: 2, extraKmChargeRate: 20, delayFeePerDay: 750, securityDeposit: 15000, eligibleVehicleClasses: ["Sedan", "SUV", "Luxury"] },
    { name: "EV Green Sustainable Mobility", code: "SUB-EV-03", tier: "Luxury", monthlyFee: 54999, includedKmPerMonth: 3500, allowedSwapsPerMonth: 2, extraKmChargeRate: 22, delayFeePerDay: 1000, securityDeposit: 20000, eligibleVehicleClasses: ["SUV", "Luxury", "Bike"] },
  ];
  for (const p of plans) {
    await db.collection("subscriptionplans").insertOne({ companyId: COMP, ...p, isActive: true, createdAt: now, updatedAt: now });
  }

  console.log("DONE branches=4 leads=" + leadTotal + " followups=" + fuTotal + " customers=" + custTotal + " vehicles=20 packages=12 plans=3 bookings=0");
  await mongoose.disconnect();
})().catch(e => { console.error("ERR:" + e.message); process.exit(1); });

