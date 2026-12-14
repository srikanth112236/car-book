#!/usr/bin/env node
/**
 * C5 server-side signed export job drill.
 *
 * Creates a persisted export job, waits for the server worker, downloads the
 * generated file through its signed URL, re-hashes the bytes and verifies the
 * HMAC manifest signature.
 *
 * Evidence: backups/signed-export-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');

const API_BASE = String(process.env.API_BASE || 'http://localhost:4100').replace(/\/$/, '');
const ORIGIN = new URL(API_BASE).origin;
const EVIDENCE_DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');
const startedAt = new Date().toISOString();

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function api(pathname, options = {}) {
  const response = await fetch(`${API_BASE}/api/v1${pathname}`, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const evidence = {
    gate: 'C5',
    mode: 'server-side export job + signed manifest',
    startedAt,
    apiBase: API_BASE,
    checks: {},
    ok: false,
  };
  let token = null;
  let jobId = null;
  let fileRef = null;
  let db = null;

  try {
    const login = await api('/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: process.env.C5_EMAIL || 'demo@gmail.com',
        password: process.env.C5_PASSWORD || 'VedaOwner#2026!',
      }),
    });
    if (login.status !== 200 || !login.body?.accessToken) throw new Error(`login failed (${login.status})`);
    token = login.body.accessToken;
    evidence.checks.login = true;

    const created = await api('/settings/export/jobs?format=xlsx&range=monthly', {
      method: 'POST',
      token,
    });
    const job = created.body?.data || created.body;
    jobId = job?._id ? String(job._id) : null;
    evidence.createStatus = created.status;
    evidence.jobId = jobId;
    evidence.checks.jobCreated = [200, 201].includes(created.status) && Boolean(jobId);
    if (!jobId) throw new Error(`export job create failed (${created.status})`);

    let current = job;
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (current?.status === 'Completed') break;
      if (current?.status === 'Failed') throw new Error(current?.error || 'export job failed');
      await sleep(1000);
      const status = await api(`/settings/export/jobs/${jobId}`, { token });
      current = status.body?.data || status.body;
      evidence.pollStatus = status.status;
    }
    evidence.job = {
      exportNumber: current?.exportNumber,
      status: current?.status,
      fileName: current?.fileName,
      size: current?.size,
      sha256: current?.sha256,
      signature: current?.signature,
      attempts: current?.attempts,
    };
    fileRef = current?.fileRef || null;
    evidence.checks.jobCompleted = current?.status === 'Completed' && Boolean(current?.sha256);
    evidence.checks.serverGenerated = Boolean(current?.fileName && current?.size > 0 && fileRef?.includes('/export/'));

    const manifestRes = await api(`/settings/export/jobs/${jobId}/download`, { token });
    const manifest = manifestRes.body?.data || manifestRes.body;
    evidence.downloadStatus = manifestRes.status;
    evidence.checks.signedDownload = manifestRes.status === 200 && Boolean(manifest?.downloadUrl);
    evidence.manifest = {
      fileName: manifest?.fileName,
      sha256: manifest?.sha256,
      signature: manifest?.signature,
      signatureAlgorithm: manifest?.signatureAlgorithm,
      expiresAt: manifest?.expiresAt,
    };

    if (manifest?.downloadUrl) {
      const url = /^https?:\/\//i.test(manifest.downloadUrl)
        ? manifest.downloadUrl
        : `${ORIGIN}${manifest.downloadUrl}`;
      const fileRes = await fetch(url);
      const bytes = Buffer.from(await fileRes.arrayBuffer());
      evidence.fileStatus = fileRes.status;
      evidence.fileContentType = fileRes.headers.get('content-type');
      evidence.actualSha256 = sha256(bytes);
      evidence.checks.fileDownloaded = fileRes.ok && bytes.length > 0;
      evidence.checks.sha256Matches = evidence.actualSha256 === manifest.sha256;
      evidence.checks.signaturePresent = /^[a-f0-9]{64}$/i.test(String(manifest.signature || ''));
    } else {
      evidence.checks.fileDownloaded = false;
      evidence.checks.sha256Matches = false;
      evidence.checks.signaturePresent = false;
    }

    const verifyRes = await api(`/settings/export/jobs/${jobId}/verify`, { token });
    evidence.verifyStatus = verifyRes.status;
    evidence.verifyBody = verifyRes.body;
    const verify = verifyRes.body?.data || verifyRes.body;
    evidence.checks.hashVerifier = verifyRes.status === 200 && verify?.hashValid === true;
    evidence.checks.signatureVerifier = verifyRes.status === 200 && verify?.signatureValid === true;
    evidence.checks.verificationOk = verifyRes.status === 200 && verify?.ok === true;

    evidence.ok =
      evidence.checks.login &&
      evidence.checks.jobCreated &&
      evidence.checks.jobCompleted &&
      evidence.checks.serverGenerated &&
      evidence.checks.signedDownload &&
      evidence.checks.fileDownloaded &&
      evidence.checks.sha256Matches &&
      evidence.checks.signaturePresent &&
      evidence.checks.hashVerifier &&
      evidence.checks.signatureVerifier &&
      evidence.checks.verificationOk;
  } catch (error) {
    evidence.error = error.message;
    evidence.ok = false;
  } finally {
    try {
      await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
      db = mongoose.connection.db;
      if (jobId) await db.collection('exportjobs').deleteOne({ _id: new mongoose.Types.ObjectId(jobId) });
      if (fileRef) {
        const disk = path.join(process.cwd(), process.env.UPLOAD_DIR || './uploads', fileRef);
        if (disk.startsWith(path.join(process.cwd(), process.env.UPLOAD_DIR || './uploads'))) {
          await fs.promises.unlink(disk).catch(() => undefined);
        }
      }
    } catch {
      /* cleanup is best-effort */
    } finally {
      if (mongoose.connection.readyState) await mongoose.disconnect().catch(() => undefined);
    }
    evidence.finishedAt = new Date().toISOString();
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    const out = path.join(EVIDENCE_DIR, `signed-export-${startedAt.replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
    console.log(
      `${evidence.ok ? '[PASS]' : '[FAIL]'} C5 job=${evidence.checks.jobCreated} completed=${evidence.checks.jobCompleted} download=${evidence.checks.fileDownloaded} hash=${evidence.checks.sha256Matches} hashVerify=${evidence.checks.hashVerifier} signatureVerify=${evidence.checks.signatureVerifier}`,
    );
    console.log(`Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);
    process.exit(evidence.ok ? 0 : 1);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
