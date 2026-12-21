#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides Phase 8.7 security/legal launch-gate readiness report.
 *
 * Evaluates pen-test, DPDP/PII review, consent/terms, insurance/declared
 * value, state AVS/aggregator guidelines, DPIA location storage, secrets
 * management and rate-limit/abuse controls from env/json evidence refs.
 * Also scans src/rides (non-spec) for leaked secrets/PII logging and verifies
 * every rides controller carries @Throttle metadata. Never fabricates
 * approvals and never prints raw secret values.
 *
 * Usage:
 *   node scripts/rides-security-legal-gate.js
 *   node scripts/rides-security-legal-gate.js --json
 *   node scripts/rides-security-legal-gate.js --input=backups/gate-evidence-input.json --fail-on-open
 *   node scripts/rides-security-legal-gate.js --evidence-dir=backups
 *
 * Exit codes: 0 report written (default); 1 with --fail-on-open when not all
 * gates pass; 2 unexpected error.
 */
require('dotenv').config();
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const {
  buildRidesSecurityLegalGateInputFromEnv,
  evaluateRidesSecurityLegalGate,
} = require('../src/rides/security/rides-security-legal-gate.rules.ts');
const {
  scanRideTextForSecrets,
  scanRideTextForUnsafeLogging,
} = require('../src/rides/security/rides-security-scan.rules.ts');
const {
  evaluateRideAbuseSignals,
  evaluateRideRateLimit,
  resolveRidesAbusePolicy,
} = require('../src/rides/security/rides-abuse.rules.ts');

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasFlag(name) {
  return process.argv.slice(2).includes(`--${name}`) || argValue(name, 'false') === 'true';
}

function walkFiles(dir, predicate, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, predicate, acc);
    } else if (entry.isFile() && predicate(full)) {
      acc.push(full);
    }
  }
  return acc;
}

function mergeGateInput(base, override) {
  const out = { ...(base || {}) };
  for (const [key, value] of Object.entries(override || {})) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      out[key] &&
      typeof out[key] === 'object' &&
      !Array.isArray(out[key])
    ) {
      out[key] = { ...out[key], ...value };
    } else {
      out[key] = value;
    }
  }
  return out;
}

function scanRidesSource(sourceRoot, now) {
  const files = walkFiles(
    sourceRoot,
    (full) => full.endsWith('.ts') && !full.endsWith('.spec.ts'),
  );
  const secretFindings = [];
  const unsafeLogFindings = [];
  for (const file of files) {
    const relative = path.relative(path.join(sourceRoot, '..', '..'), file).replace(/\\/g, '/');
    const text = fs.readFileSync(file, 'utf8');
    for (const finding of scanRideTextForSecrets(text)) {
      secretFindings.push({
        kind: finding.kind,
        file: relative,
        line: finding.line,
        column: finding.column,
      });
    }
    for (const finding of scanRideTextForUnsafeLogging(text)) {
      unsafeLogFindings.push({
        file: relative,
        line: finding.line,
        reason: finding.reason,
        term: finding.term,
      });
    }
  }

  const controllerFiles = files.filter((full) => full.endsWith('.controller.ts'));
  const unthrottledControllers = [];
  for (const file of controllerFiles) {
    const text = fs.readFileSync(file, 'utf8');
    if (!/@Throttle\s*\(/.test(text)) {
      unthrottledControllers.push(path.basename(file));
    }
  }

  const policy = resolveRidesAbusePolicy(process.env);
  const allow = evaluateRideRateLimit({
    hits: [],
    now,
    limit: policy.limits.quote,
    windowSec: policy.windowSec,
  });
  const block = evaluateRideRateLimit({
    hits: [now.getTime()],
    now,
    limit: 1,
    windowSec: policy.windowSec,
  });
  const abuse = evaluateRideAbuseSignals(
    {
      now,
      otpFailures: Array.from({ length: policy.otpMaxFailures }, (_value, index) => now.getTime() - index * 1000),
    },
    policy,
  );
  const abuseSmokeOk =
    allow.allowed === true &&
    block.allowed === false &&
    block.retryAfterSec > 0 &&
    abuse.blocked === true &&
    abuse.reasons.some((reason) => reason.code === 'OTP_FAILURE_LIMIT');

  return {
    filesScanned: files.length,
    controllersChecked: controllerFiles.length,
    unthrottledControllers: unthrottledControllers.sort(),
    secretFindings,
    unsafeLogFindings,
    abuseSmoke: {
      ok: abuseSmokeOk,
      rateLimitAllowOk: allow.allowed === true,
      rateLimitBlockOk: block.allowed === false && block.retryAfterSec > 0,
      otpAbuseBlockOk: abuse.blocked === true,
    },
  };
}

function main() {
  const startedAt = new Date();
  const backendRoot = path.resolve(__dirname, '..');
  const sourceRoot = path.join(backendRoot, 'src', 'rides');
  const evidenceDir = path.resolve(backendRoot, argValue('evidence-dir', 'backups'));
  const env = process.env;

  let input = buildRidesSecurityLegalGateInputFromEnv(env);
  const inputPath = argValue('input', '');
  if (inputPath) {
    const resolvedInput = path.isAbsolute(inputPath) ? inputPath : path.resolve(process.cwd(), inputPath);
    const parsed = JSON.parse(fs.readFileSync(resolvedInput, 'utf8'));
    input = mergeGateInput(input, parsed);
  }

  const scan = scanRidesSource(sourceRoot, startedAt);
  input.secrets = {
    ...(input.secrets || {}),
    leakedSecrets: scan.secretFindings,
    unsafeLogFindings: scan.unsafeLogFindings,
  };
  input.rateLimit = {
    ...(input.rateLimit || {}),
    controllerThrottlesVerified:
      scan.controllersChecked > 0 && scan.unthrottledControllers.length === 0,
    abuseEvaluatorVerified: scan.abuseSmoke.ok,
    controllerFileCount: scan.controllersChecked,
    unthrottledControllers: scan.unthrottledControllers,
  };

  const result = evaluateRidesSecurityLegalGate(input, env, startedAt);
  fs.mkdirSync(evidenceDir, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
  const out = path.join(evidenceDir, `rides-security-legal-gate-${stamp}.json`);
  const evidence = {
    ...result,
    finishedAt: new Date().toISOString(),
    localSourceScan: {
      root: 'src/rides',
      filesScanned: scan.filesScanned,
      controllersChecked: scan.controllersChecked,
      unthrottledControllers: scan.unthrottledControllers,
      secretFindingCount: scan.secretFindings.length,
      secretFindings: scan.secretFindings,
      unsafeLogFindingCount: scan.unsafeLogFindings.length,
      unsafeLogFindings: scan.unsafeLogFindings,
      abuseSmoke: scan.abuseSmoke,
    },
    evidenceFile: out,
  };
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));

  if (hasFlag('json')) {
    console.log(JSON.stringify(evidence, null, 2));
  } else {
    console.log(`Rides security/legal gate @ ${evidence.generatedAt}`);
    console.log(
      `Overall: ${evidence.overallStatus.toUpperCase()} | readyForLaunch=${evidence.readyForLaunch} | localControlsPassed=${evidence.localControlsPassed} | pass=${evidence.counts.pass} open=${evidence.counts.open} fail=${evidence.counts.fail}`,
    );
    for (const gate of evidence.gates) {
      console.log(
        `  [${gate.status.toUpperCase()}] ${gate.id} (${gate.requiresExternalSignoff ? 'external sign-off' : 'local control'}) - ${gate.title}`,
      );
      for (const blocker of gate.blockers.slice(0, 8)) {
        console.log(`      - ${blocker}`);
      }
      if (gate.blockers.length > 8) {
        console.log(`      - ... ${gate.blockers.length - 8} more blocker(s)`);
      }
    }
    const local = evidence.localSourceScan;
    console.log(
      `Local source scan: files=${local.filesScanned} controllers=${local.controllersChecked} unthrottled=${local.unthrottledControllers.length} secretFindings=${local.secretFindingCount} unsafeLogFindings=${local.unsafeLogFindingCount} abuseSmoke=${local.abuseSmoke.ok}`,
    );
    if (evidence.openExternalGates.length) {
      console.log(`OPEN external gates: ${evidence.openExternalGates.join(', ')}`);
    }
    console.log(`Evidence: ${out}`);
  }

  if (hasFlag('fail-on-open') && !evidence.readyForLaunch) {
    process.exit(1);
  }
  process.exit(0);
}

try {
  main();
} catch (error) {
  console.error(`Rides security/legal gate failed: ${error?.message || error}`);
  process.exit(2);
}
