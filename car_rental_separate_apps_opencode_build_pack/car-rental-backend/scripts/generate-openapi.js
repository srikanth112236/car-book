#!/usr/bin/env node
/**
 * Lightweight OpenAPI generator from Nest controller decorators. It does not
 * replace @nestjs/swagger runtime docs; it guarantees CI can generate a typed
 * client and contract-test route coverage without booting a database.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'openapi.json');
const METHODS = ['Get', 'Post', 'Patch', 'Put', 'Delete'];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.controller.ts')) out.push(full);
  }
  return out;
}

const paths = {};
for (const file of walk(SRC)) {
  const source = fs.readFileSync(file, 'utf8');
  const baseMatch = source.match(/@Controller\(([^)]*)\)/);
  if (!baseMatch) continue;
  const baseRaw = baseMatch[1].replace(/['"`\s]/g, '').replace(/^\/+|\/+$/g, '');
  const base = baseRaw ? `/${baseRaw}` : '';
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(new RegExp(`@(${METHODS.join('|')})\\(([^)]*)\\)`));
    if (!match) continue;
    const pathRaw = match[2].replace(/['"`\s]/g, '').replace(/^\/+|\/+$/g, '');
    const fullPath = `/api/v1${base}${pathRaw ? `/${pathRaw}` : ''}`
      .replace(/\/+/g, '/')
      .replace(/\/$/, '')
      .replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    const method = match[1].toLowerCase();
    let operationId = `${method}_${fullPath.replace(/[^a-zA-Z0-9]+/g, '_')}`;
    for (let j = i + 1; j < Math.min(i + 6, lines.length); j += 1) {
      const nameMatch = lines[j].match(/^\s*(?:async\s+)?([a-zA-Z0-9_]+)\s*\(/);
      if (nameMatch) {
        const controllerName = path.basename(file, '.controller.ts').replace(/[^a-zA-Z0-9]+/g, '_');
        operationId = `${controllerName}_${nameMatch[1]}`;
        break;
      }
    }
    paths[fullPath] = {
      ...(paths[fullPath] || {}),
      [method]: {
        operationId,
        tags: [path.basename(file, '.controller.ts')],
        responses: {
          200: { description: 'Success' },
          201: { description: 'Created' },
          400: { description: 'Bad request' },
          401: { description: 'Unauthorized' },
          403: { description: 'Forbidden' },
        },
        security: [{ bearerAuth: [] }],
      },
    };
  }
}

const document = {
  openapi: '3.0.3',
  info: { title: 'Car Rental Backend', version: '1.0', description: 'Generated route contract' },
  servers: [{ url: '/' }],
  paths,
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'api-key': { type: 'apiKey', in: 'header', name: 'x-api-key' },
    },
  },
};

fs.writeFileSync(OUT, JSON.stringify(document, null, 2));
console.log(`Wrote ${Object.keys(paths).length} OpenAPI paths to ${OUT}`);
