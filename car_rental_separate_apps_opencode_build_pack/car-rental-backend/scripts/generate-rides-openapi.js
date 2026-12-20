#!/usr/bin/env node
/**
 * Generates the local rides OpenAPI contract (Phase 0) from the canonical
 * route manifest + DTO schema registry. Does not boot Nest or need MongoDB.
 *
 * Output: docs/rides/openapi-rides.json
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(ROOT, '..', 'docs', 'rides', 'openapi-rides.json');

const { buildRidesOpenApiDocument, RIDE_ROUTE_COUNT } = require(
  path.join(ROOT, 'src', 'rides', 'contracts', 'ride-openapi.ts'),
);

const document = buildRidesOpenApiDocument();
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(document, null, 2) + '\n');
const pathCount = Object.keys(document.paths).length;
const schemaCount = Object.keys(document.components.schemas).length;
console.log(
  `Wrote ${RIDE_ROUTE_COUNT} rides contract routes (${pathCount} paths, ${schemaCount} schemas) to ${OUT}`,
);
