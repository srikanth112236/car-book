#!/usr/bin/env node
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BACKEND = path.join(ROOT, 'car-rental-backend', 'src');
const FRONTEND = path.join(ROOT, 'car-rental-frontend', 'src');

function walk(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

function countRoutes(file) {
  const source = fs.readFileSync(file, 'utf8');
  const matches = source.match(/@(Get|Post|Patch|Put|Delete)\(/g);
  return matches ? matches.length : 0;
}

const controllers = walk(BACKEND, (f) => f.endsWith('.controller.ts'));
const schemas = walk(BACKEND, (f) => f.endsWith('.schema.ts'));
const modules = walk(BACKEND, (f) => f.endsWith('.module.ts'));
const pages = walk(FRONTEND, (f) => f.endsWith('.tsx') && f.includes(`${path.sep}pages${path.sep}`));
const components = walk(FRONTEND, (f) => f.endsWith('.tsx') && f.includes(`${path.sep}components${path.sep}`));
const frontendTests = walk(FRONTEND, (f) => /\.(test|spec)\.(ts|tsx)$/.test(f));
const backendTests = walk(BACKEND, (f) => /\.spec\.ts$/.test(f));
const routes = controllers.map((file) => ({
  file: path.relative(ROOT, file),
  routes: countRoutes(file),
}));

const schedulerFile = path.join(BACKEND, 'common', 'scheduler', 'scheduler.service.ts');
const schedulerSource = fs.existsSync(schedulerFile) ? fs.readFileSync(schedulerFile, 'utf8') : '';
const jobs = [...schedulerSource.matchAll(/setInterval\(\(\) => void this\.(\w+)/g)].map((m) => m[1]);

const navFile = path.join(FRONTEND, 'app', 'nav.ts');
const navSource = fs.existsSync(navFile) ? fs.readFileSync(navFile, 'utf8') : '';
const navs = [...navSource.matchAll(/export const (\w+_NAV)\b/g)].map((m) => m[1]);

const registerFiles = fs.readdirSync(ROOT).filter((f) => /(STATUS|PENDING|AUDIT|GAPS|CLOSURE|PLAN|CHECKLIST).*\.(md|html)$/i.test(f));

const result = {
  generatedAt: new Date().toISOString(),
  workingDirectory: ROOT,
  backend: {
    modules: modules.length,
    controllers: controllers.length,
    routes: routes.reduce((sum, r) => sum + r.routes, 0),
    schemas: schemas.length,
    tests: backendTests.length,
    scheduledJobs: jobs,
  },
  frontend: {
    pages: pages.length,
    components: components.length,
    tests: frontendTests.length,
    roleNavs: navs,
  },
  routeFiles: routes.sort((a, b) => b.routes - a.routes).slice(0, 40),
  registers: registerFiles,
};

const out = path.join(ROOT, 'TRUTH-BASELINE-2026-11-20.json');
fs.writeFileSync(out, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
