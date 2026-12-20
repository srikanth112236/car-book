#!/usr/bin/env node
/**
 * Generates the delivery + rider platform OpenAPI contract (Chunk 0.2) from the
 * route manifest and shared DTO classes. Does not boot Nest or need MongoDB.
 *
 * Output: docs/delivery/openapi-delivery.json
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(ROOT, '..', 'docs', 'delivery', 'openapi-delivery.json');

const { buildDeliveryOpenApiDocument, DELIVERY_CONTRACT_ROUTE_COUNT } = require(
  path.join(ROOT, 'src', 'delivery', 'contracts', 'delivery-openapi.ts'),
);

const document = buildDeliveryOpenApiDocument();
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(document, null, 2) + '\n');
const pathCount = Object.keys(document.paths).length;
const schemaCount = Object.keys(document.components.schemas).length;
console.log(
  `Wrote ${DELIVERY_CONTRACT_ROUTE_COUNT} delivery contract routes (${pathCount} paths, ${schemaCount} schemas) to ${OUT}`,
);
