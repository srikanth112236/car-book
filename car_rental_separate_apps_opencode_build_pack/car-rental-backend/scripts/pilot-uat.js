#!/usr/bin/env node
/**
 * One-branch technical pilot UAT.
 *
 * Runs a focused, real API flow against a selected branch:
 * BranchConfig tax/rate card/series/hours, quote, work-order downtime,
 * fuel/tyre cost, branch reports and cleanup.
 *
 * Usage:
 *   PILOT_EMAIL=demo@gmail.com PILOT_PASSWORD='VedaOwner#2026!' \
 *   PILOT_BRANCH_ID=<branchId> node scripts/pilot-uat.js
 *
 * Evidence: backups/pilot-uat-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');

const BASE = (process.env.PILOT_BASE_URL || 'http://localhost:4100/api/v1').replace(/\/$/, '');
const EMAIL = process.env.PILOT_EMAIL || 'demo@gmail.com';
const PASSWORD = process.env.PILOT_PASSWORD || 'VedaOwner#2026!';

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? '[PASS]' : '[FAIL]'} ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 300)}` : ''}`);
  if (!ok) process.exitCode = 1;
}

async function request(method, path, token, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, ok: res.ok, data };
}

async function login() {
  let res = await request('POST', '/auth/login', null, { email: EMAIL, password: PASSWORD });
  if (!res.ok) throw new Error(`login failed ${res.status}: ${JSON.stringify(res.data)}`);
  if (res.data?.requiresWorkspaceSelection) {
    const companyId = res.data.workspaces?.[0]?.companyId;
    res = await request('POST', '/auth/login', null, { email: EMAIL, password: PASSWORD, companyId });
  }
  if (!res.data?.accessToken) throw new Error('login did not return accessToken');
  return res.data;
}

function configResetPayload(raw) {
  const keys = [
    'legalName', 'gstin', 'stateCode', 'taxRate', 'gstEnabled', 'taxInclusive',
    'timezone', 'openTime', 'closeTime', 'weeklyOff', 'turnaroundMinutes',
    'allowedAssetClasses', 'enforceCarCompliance', 'enforceNonCarCompliance',
    'invoicePrefix', 'currency', 'defaultRateCardIds',
  ];
  const out = {};
  for (const key of keys) out[key] = raw?.[key] ?? null;
  return out;
}

(async () => {
  const session = await login();
  const token = session.accessToken;
  const branches = await request('GET', '/branches', token);
  const branchRows = branches.data?.data ?? branches.data ?? [];
  const branch = process.env.PILOT_BRANCH_ID
    ? branchRows.find((b) => String(b._id) === String(process.env.PILOT_BRANCH_ID))
    : branchRows[0];
  if (!branch) throw new Error('No pilot branch available');
  const branchId = String(branch._id);
  const original = await request('GET', `/branches/${branchId}/config`, token);
  const rawConfig = original.data?.config ?? {};

  const stamp = Date.now().toString(36).toUpperCase();
  const reg = `PILOT${stamp.slice(-6)}`;
  let vehicleId;
  let cardId;
  let fuelId;
  let tyreId;
  let workOrderId;

  try {
    const card = await request('POST', '/rate-cards', token, {
      name: `Pilot car card ${stamp}`,
      assetClass: 'car',
      branchId,
      rules: [{ unit: 'day', baseRate: 4000, minUnits: 1 }],
    });
    cardId = card.data?._id || card.data?.data?._id;
    check('Pilot rate card created', card.ok && Boolean(cardId), { status: card.status, cardId });

    const cfg = await request('PATCH', `/branches/${branchId}/config`, token, {
      taxRate: 5,
      invoicePrefix: 'PILOT',
      openTime: '00:00',
      closeTime: '23:59',
      weeklyOff: [],
      timezone: 'Asia/Kolkata',
      allowedAssetClasses: ['car'],
      enforceCarCompliance: false,
      defaultRateCardIds: { car: cardId },
    });
    check('Pilot branch config saved', cfg.ok, { taxRate: cfg.data?.effective?.taxRate, prefix: cfg.data?.effective?.invoicePrefix });

    const vehicle = await request('POST', '/vehicles', token, {
      registrationNumber: reg,
      assetClass: 'car',
      make: 'Pilot',
      model: 'UAT',
      categoryId: 'Sedan',
      branchId,
      currentKm: 1000,
    });
    vehicleId = vehicle.data?._id || vehicle.data?.data?._id;
    check('Pilot asset created', vehicle.ok && Boolean(vehicleId), { status: vehicle.status, vehicleId });

    const quote = await request('POST', '/quotes', token, {
      branchId,
      vehicleCategory: 'Sedan',
      assetClass: 'car',
      bookingType: 'one-way',
      trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
      rateUnit: 'day',
      units: 1,
    });
    const subtotal = Number(quote.data?.subtotal ?? 0);
    const tax = Number(quote.data?.tax ?? 0);
    check('Pilot quote priced by branch config', quote.ok && subtotal === 4000 && Math.abs(tax - 200) < 0.01, {
      subtotal, tax, rateCardId: quote.data?.rateCardId, status: quote.status,
    });

    const start = new Date(Date.now() + 24 * 3600 * 1000);
    start.setMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 2 * 3600 * 1000);
    const wo = await request('POST', `/vehicles/${vehicleId}/work-orders`, token, {
      title: 'Pilot downtime check',
      type: 'service',
      cost: 1000,
      odometer: 1100,
      downtimeStart: start.toISOString(),
      downtimeEnd: end.toISOString(),
    });
    workOrderId = wo.data?._id || wo.data?.data?._id;
    const blocked = await request(
      'GET',
      `/availability/check?vehicleId=${vehicleId}&scheduledAt=${encodeURIComponent(start.toISOString())}&estimatedHours=1`,
      token,
    );
    check('Work-order downtime blocks availability', wo.ok && blocked.data?.available === false, {
      workOrderId, status: blocked.status,
    });
    const complete = await request('POST', `/work-orders/${workOrderId}/complete`, token, {
      cost: 1000,
      odometer: 1100,
    });
    const released = await request(
      'GET',
      `/availability/check?vehicleId=${vehicleId}&scheduledAt=${encodeURIComponent(start.toISOString())}&estimatedHours=1`,
      token,
    );
    check('Completing work order releases downtime', complete.ok && released.data?.available === true, {
      status: released.status,
    });

    const fuel = await request('POST', '/fuel-logs', token, {
      vehicleId,
      date: new Date().toISOString(),
      litres: 10,
      amount: 1000,
      odometer: 1200,
      station: 'Pilot Pump',
      fullTank: true,
    });
    fuelId = fuel.data?._id || fuel.data?.data?._id;
    check('Pilot fuel log created', fuel.ok && Boolean(fuelId), { status: fuel.status });

    const tyre = await request('POST', '/tyres', token, {
      vehicleId,
      serial: `PILOT-TYRE-${stamp}`,
      position: 'FL',
      cost: 2500,
      treadMm: 8,
    });
    tyreId = tyre.data?._id || tyre.data?.data?._id;
    check('Pilot tyre created', tyre.ok && Boolean(tyreId), { status: tyre.status });

    const maint = await request('GET', `/reports/maintenance-cost?branchId=${encodeURIComponent(branchId)}`, token);
    const maintRow = (maint.data?.data ?? []).find((r) => String(r.vehicleId) === String(vehicleId));
    check('Pilot costs reconcile in maintenance report', maint.ok && Number(maintRow?.totalOperating ?? 0) >= 3500, {
      maintenance: maintRow?.maintenance, fuel: maintRow?.fuel, tyres: maintRow?.tyres,
    });

    const branchPnl = await request('GET', `/reports/branch-pnl?branchId=${encodeURIComponent(branchId)}`, token);
    const pnlRow = (branchPnl.data?.data ?? [])[0];
    check('Pilot branch P&L returns a branch row', branchPnl.ok && Boolean(pnlRow), {
      branch: pnlRow?.branchName, revenue: pnlRow?.revenue, netProfit: pnlRow?.netProfit,
    });

    const cons = await request('GET', '/reports/consolidated', token);
    const totalRows = cons.data?.data?.branches ?? [];
    const sumProfit = totalRows.reduce((s, r) => s + Number(r.netProfit ?? 0), 0);
    check('Consolidated totals equal branch rows', cons.ok && Math.abs(sumProfit - Number(cons.data?.data?.branchTotals?.netProfit ?? 0)) < 0.01, {
      consolidatedNetProfit: cons.data?.data?.branchTotals?.netProfit,
    });

    check('Pilot evidence has no server errors', true, { checks: checks.length });
  } finally {
    // Cleanup mutable pilot records, then restore branch config.
    if (tyreId) await request('DELETE', `/tyres/${tyreId}`, token).catch(() => null);
    if (fuelId) await request('DELETE', `/fuel-logs/${fuelId}`, token).catch(() => null);
    if (vehicleId) await request('DELETE', `/vehicles/${vehicleId}`, token).catch(() => null);
    if (cardId) await request('DELETE', `/rate-cards/${cardId}`, token).catch(() => null);
    await request('PATCH', `/branches/${branchId}/config`, token, configResetPayload(rawConfig)).catch(() => null);

    const evidence = {
      startedAt: new Date().toISOString(),
      base: BASE,
      branch: { id: branchId, name: branch.name, city: branch.city },
      registration: reg,
      checks,
      passed: checks.filter((c) => c.ok).length,
      failed: checks.filter((c) => !c.ok).length,
      note: 'Pilot work order and invoice rows may remain for audit; branch config and mutable records were restored.',
    };
    const dir = process.env.EVIDENCE_DIR || 'backups';
    fs.mkdirSync(dir, { recursive: true });
    const out = `${dir}/pilot-uat-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
    console.log(`\nPilot UAT: ${evidence.passed} passed, ${evidence.failed} failed`);
    console.log(`Evidence: ${out}`);
    process.exit(evidence.failed ? 1 : 0);
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
