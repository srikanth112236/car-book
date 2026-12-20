import 'reflect-metadata';
import { getMetadataStorage } from 'class-validator';
import {
  RIDES_API_VERSION,
  RIDES_CONTRACT_VERSION,
  RIDES_HEADERS,
  RIDES_IDEMPOTENCY_KEY_PATTERN,
  RIDES_IDEMPOTENCY_TTL_HOURS,
  RIDE_SECURITY_SCHEMES,
} from './ride-contract-headers';
import { RIDE_ROUTES, RideRouteContract } from './ride-route-manifest';
import {
  RIDE_COMMISSION_SLABS,
  RIDE_DUES_CAPS_PAISE,
  RIDE_ONLINE_POLICY,
  RIDE_PASS_DEFAULTS,
  RIDE_PAYOUT_POLICY_DEFAULTS,
  RIDE_PLATFORM_FEE_PAISE,
} from './ride-money.rules';
import { RIDE_ERROR_CODES, RIDE_SETTLEMENT_MODES } from './ride-domain';
import {
  RIDE_ARRAY_ITEM_OVERRIDES,
  RIDE_DTO_REGISTRY,
  RIDE_RAW_WEBHOOK_DTOS,
  RideDtoClass,
} from './dto-registry';

type JsonSchema = Record<string, unknown>;
type ValidationMetadata = {
  propertyName?: string;
  type?: string;
  name?: string;
  constraints?: unknown[];
  each?: boolean;
};

const REF = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` });

function isClassFunction(value: unknown): value is RideDtoClass {
  return typeof value === 'function' && /^[A-Z]/.test((value as { name?: string }).name || '');
}

function nestedDtoName(designType: unknown): string | undefined {
  if (!isClassFunction(designType)) return undefined;
  const name = designType.name;
  if (RIDE_RAW_WEBHOOK_DTOS.has(name)) return undefined;
  return RIDE_DTO_REGISTRY[name] ? name : undefined;
}

function schemaFromMetas(
  dtoName: string,
  propName: string,
  metas: ValidationMetadata[],
  designType: unknown,
): { schema: JsonSchema; optional: boolean } {
  const names = new Set(metas.map((m) => m.name).filter(Boolean) as string[]);
  const byName = (name: string) => metas.find((m) => m.name === name);
  const optional = metas.some((m) => m.type === 'conditionalValidation');
  const schema: JsonSchema = {};

  const enumMeta = byName('isIn');
  const enumValues = enumMeta && Array.isArray(enumMeta.constraints?.[0]) ? enumMeta.constraints[0] : undefined;

  const isArrayProp =
    designType === Array ||
    names.has('isArray') ||
    metas.some((m) => m.each) ||
    Boolean(RIDE_ARRAY_ITEM_OVERRIDES[`${dtoName}.${propName}`]);

  const pickScalar = (each: boolean): JsonSchema => {
    const item: JsonSchema = {};
    if (enumValues) {
      item.enum = enumValues;
      const nonStrings = enumValues.some((v: unknown) => typeof v !== 'string');
      item.type = nonStrings ? 'number' : 'string';
    } else if (names.has('isNumber') || names.has('isInt')) {
      item.type = names.has('isInt') ? 'integer' : 'number';
    } else if (names.has('isBoolean')) {
      item.type = 'boolean';
    } else if (names.has('isDateString')) {
      item.type = 'string';
      item.format = 'date-time';
    } else if (names.has('isString') || names.has('matches') || names.has('isLength') || names.has('maxLength') || names.has('minLength')) {
      item.type = 'string';
    } else if (each && designType === Array) {
      item.type = 'string';
    } else if (designType === Boolean) {
      item.type = 'boolean';
    } else if (designType === Number) {
      item.type = 'number';
    } else if (designType === String) {
      item.type = 'string';
    } else {
      item.type = 'object';
      item.additionalProperties = true;
    }
    return item;
  };

  const hasNestedMeta = metas.some((m) => m.type === 'nestedValidation');
  const hasNestedArrayMeta = metas.some((m) => m.type === 'nestedValidation' && m.each);
  if (hasNestedMeta && !hasNestedArrayMeta) {
    const nested = nestedDtoName(designType);
    if (nested && !isArrayProp) {
      return { schema: REF(nested), optional };
    }
  }

  if (isArrayProp) {
    const override = RIDE_ARRAY_ITEM_OVERRIDES[`${dtoName}.${propName}`];
    if (override && override !== 'string' && override !== 'object' && RIDE_DTO_REGISTRY[override]) {
      schema.items = REF(override);
    } else if (override === 'object') {
      schema.items = { type: 'object', additionalProperties: true };
    } else {
      schema.items = pickScalar(true);
    }
    schema.type = 'array';
    const maxSize = byName('arrayMaxSize');
    const minSize = byName('arrayMinSize');
    if (maxSize?.constraints?.[0] !== undefined) schema.maxItems = Number(maxSize.constraints[0]);
    if (minSize?.constraints?.[0] !== undefined) schema.minItems = Number(minSize.constraints[0]);
    return { schema, optional };
  }

  Object.assign(schema, pickScalar(false));
  const min = byName('min');
  const max = byName('max');
  if (min?.constraints?.[0] !== undefined) schema.minimum = Number(min.constraints[0]);
  if (max?.constraints?.[0] !== undefined) schema.maximum = Number(max.constraints[0]);
  const length = byName('isLength');
  if (length?.constraints) {
    if (length.constraints[0] !== undefined) schema.minLength = Number(length.constraints[0]);
    if (length.constraints[1] !== undefined) schema.maxLength = Number(length.constraints[1]);
  }
  const maxLength = byName('maxLength');
  const minLength = byName('minLength');
  if (maxLength?.constraints?.[0] !== undefined) schema.maxLength = Number(maxLength.constraints[0]);
  if (minLength?.constraints?.[0] !== undefined) schema.minLength = Number(minLength.constraints[0]);
  const matches = byName('matches');
  if (matches?.constraints?.[0] instanceof RegExp) schema.pattern = matches.constraints[0].source;
  return { schema, optional };
}

export function generateRideDtoSchemas(): Record<string, JsonSchema> {
  const storage = getMetadataStorage();
  const schemas: Record<string, JsonSchema> = {};
  for (const [dtoName, dtoClass] of Object.entries(RIDE_DTO_REGISTRY)) {
    if (RIDE_RAW_WEBHOOK_DTOS.has(dtoName)) {
      schemas[dtoName] = {
        type: 'object',
        additionalProperties: true,
        description: 'Raw gateway payload; signature is verified over the raw body before parsing/validation.',
      };
      continue;
    }
    const metas = storage.getTargetValidationMetadatas(dtoClass, '', false, false);
    if (!metas.length) continue;
    const properties: Record<string, JsonSchema> = {};
    const required: string[] = [];
    const grouped = new Map<string, ValidationMetadata[]>();
    for (const meta of metas) {
      if (!meta.propertyName) continue;
      const list = grouped.get(meta.propertyName) || [];
      list.push(meta);
      grouped.set(meta.propertyName, list);
    }
    for (const [propName, propMetas] of grouped) {
      const designType = Reflect.getMetadata('design:type', dtoClass.prototype, propName);
      const { schema, optional } = schemaFromMetas(dtoName, propName, propMetas, designType);
      properties[propName] = schema;
      if (!optional) required.push(propName);
    }
    schemas[dtoName] = {
      type: 'object',
      properties,
      ...(required.length ? { required } : {}),
      additionalProperties: false,
    };
  }
  return schemas;
}

function responseSchemaRef(responseDto: string): JsonSchema {
  if (responseDto.endsWith('[]')) return { type: 'array', items: REF(responseDto.slice(0, -2)) };
  return REF(responseDto);
}

function queryParameters(queryDto: string | undefined, schemas: Record<string, JsonSchema>): Array<Record<string, unknown>> {
  if (!queryDto) return [];
  const schema = schemas[queryDto] as { properties?: Record<string, JsonSchema>; required?: string[] } | undefined;
  if (!schema?.properties) return [];
  const required = new Set(schema.required || []);
  return Object.entries(schema.properties).map(([name, propSchema]) => ({
    name,
    in: 'query',
    required: required.has(name),
    schema: propSchema,
  }));
}

const RESPONSE_HEADERS = {
  [RIDES_HEADERS.apiVersion]: {
    description: 'Contract major version echoed on every rides response',
    schema: { type: 'string', enum: [RIDES_API_VERSION] },
  },
  [RIDES_HEADERS.correlationId]: {
    description: 'Correlation id for support/audit tracing',
    schema: { type: 'string' },
  },
};

function standardErrorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: REF('RideApiError') } },
  };
}

function buildOperation(route: RideRouteContract, schemas: Record<string, JsonSchema>): Record<string, unknown> {
  const parameters: Array<Record<string, unknown>> = [];
  for (const match of route.path.matchAll(/\{([A-Za-z0-9_]+)\}/g)) {
    parameters.push({ name: match[1], in: 'path', required: true, schema: { type: 'string' } });
  }
  parameters.push(...queryParameters(route.queryDto, schemas));

  if (route.idempotency === 'required' || route.idempotency === 'optional') {
    parameters.push({
      name: RIDES_HEADERS.idempotencyKey,
      in: 'header',
      required: route.idempotency === 'required',
      description: `Idempotency key (required=${route.idempotency === 'required'}, TTL ${RIDES_IDEMPOTENCY_TTL_HOURS}h)`,
      schema: { type: 'string', pattern: RIDES_IDEMPOTENCY_KEY_PATTERN },
    });
  }

  if (route.auth === 'webhookSignature') {
    parameters.push(
      {
        name: RIDES_HEADERS.razorpaySignature,
        in: 'header',
        required: false,
        description: 'Razorpay HMAC-SHA256 signature over the raw body (live gateway webhooks)',
        schema: { type: 'string' },
      },
      {
        name: RIDES_HEADERS.razorpayEventId,
        in: 'header',
        required: false,
        description: 'Razorpay event id header when present; dedupe key for idempotent replay',
        schema: { type: 'string' },
      },
      {
        name: RIDES_HEADERS.webhookSignature,
        in: 'header',
        required: false,
        description: 'Dev/internal HMAC-SHA256 signature over `${timestamp}.${rawBody}`',
        schema: { type: 'string' },
      },
      {
        name: RIDES_HEADERS.webhookTimestamp,
        in: 'header',
        required: false,
        description: 'Timestamp for X-Rides-Signature replay protection',
        schema: { type: 'string' },
      },
      {
        name: RIDES_HEADERS.webhookEventId,
        in: 'header',
        required: false,
        description: 'Event id for idempotent replay protection',
        schema: { type: 'string' },
      },
    );
  }

  const operation: Record<string, unknown> = {
    tags: [route.tag],
    operationId: route.operationId,
    summary: route.summary,
    ...(route.notes ? { description: route.notes } : {}),
    'x-auth-namespace': route.auth,
    ...(route.featureFlag ? { 'x-feature-flag': route.featureFlag } : {}),
    ...(route.rateLimit ? { 'x-rate-limit': route.rateLimit } : {}),
    ...(route.idempotency ? { 'x-idempotency': route.idempotency } : {}),
    ...(parameters.length ? { parameters } : {}),
    responses: {
      [String(route.successStatus)]: {
        description: 'Success',
        headers: RESPONSE_HEADERS,
        content: {
          [route.responseContentType || 'application/json']: { schema: responseSchemaRef(route.responseDto) },
        },
      },
      400: standardErrorResponse('Validation error / invalid input'),
      401: standardErrorResponse('Missing or invalid credentials'),
      403: standardErrorResponse('Forbidden / wrong namespace or ownership'),
      404: standardErrorResponse('Not found'),
      409: standardErrorResponse('Conflict (already taken / expired / invalid transition)'),
      422: standardErrorResponse('Policy rejection (serviceability, online-only, dues cap, amount mismatch)'),
      429: standardErrorResponse('Rate limited'),
      503: standardErrorResponse('Provider/feature unavailable (fail closed)'),
    },
  };

  const scheme = RIDE_SECURITY_SCHEMES[route.auth];
  operation.security = scheme ? [{ [scheme]: [] }] : [];

  if (route.requestDto) {
    if (!RIDE_DTO_REGISTRY[route.requestDto]) {
      throw new Error(`Unknown request DTO ${route.requestDto} on ${route.method} ${route.path}`);
    }
    operation.requestBody = {
      required: true,
      content: { 'application/json': { schema: REF(route.requestDto) } },
    };
  }
  return operation;
}

export interface RidesOpenApiDocument {
  openapi: string;
  info: { title: string; version: string; description: string };
  servers: Array<{ url: string }>;
  tags: Array<{ name: string; description: string }>;
  paths: Record<string, Record<string, unknown>>;
  components: {
    securitySchemes: Record<string, unknown>;
    schemas: Record<string, JsonSchema>;
  };
}

export function buildRidesOpenApiDocument(): RidesOpenApiDocument {
  const schemas = generateRideDtoSchemas();
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of RIDE_ROUTES) {
    const method = route.method.toLowerCase();
    if (!paths[route.path]) paths[route.path] = {};
    paths[route.path][method] = buildOperation(route, schemas);
  }
  const errorCodes = Object.keys(RIDE_ERROR_CODES);
  return {
    openapi: '3.0.3',
    info: {
      title: 'WheelHouse Local Rides API (Phase 0 contract)',
      version: `${RIDES_API_VERSION}.0`,
      description: [
        `Contract version ${RIDES_CONTRACT_VERSION}. Local on-demand passenger rides only (bike, auto, cab hatchback/sedan/SUV).`,
        'Money convention: all amounts are integer paise (`...Paise`).',
        `Commission slabs (marginal per IST day): ${RIDE_COMMISSION_SLABS.map((s) => `${s.fromRide}-${s.toRide ?? '+'} @ ${s.rateBps / 100}%`).join(', ')}.`,
        `Platform fee ${RIDE_PLATFORM_FEE_PAISE} paise (additive customer charge). Pass ${RIDE_PASS_DEFAULTS.pricePaise} paise/month.`,
        `Online rule ${RIDE_ONLINE_POLICY.minOnlineSharePct}% over last ${RIDE_ONLINE_POLICY.rollingWindowRides} rides (min sample ${RIDE_ONLINE_POLICY.minSampleRides}, recovery ${RIDE_ONLINE_POLICY.recoveryHysteresisPct}%).`,
        `Dues caps paise: ${Object.entries(RIDE_DUES_CAPS_PAISE).map(([k, v]) => `${k} soft ${v.softPaise}/hard ${v.hardPaise}`).join(', ')}.`,
        `Instant payout defaults: ${RIDE_PAYOUT_POLICY_DEFAULTS.freeInstantPayoutsPerDay} free/day above ${RIDE_PAYOUT_POLICY_DEFAULTS.freeInstantMinAmountPaise} paise, extra fee ${RIDE_PAYOUT_POLICY_DEFAULTS.extraInstantFeePaise} paise.`,
        `Settlement modes: ${RIDE_SETTLEMENT_MODES.join(', ')}. Razorpay Route split is gated until finance/PA approval (see docs/rides/PAYMENTS-AND-ROUTE-COMPLIANCE.md).`,
        `Error codes: ${errorCodes.length} locked RIDE_* codes in RideApiError.code.`,
        'Base path: /api/v1 (webhooks at /webhook/rides/*). All money/state mutations require Idempotency-Key.',
        `Common headers: ${Object.values(RIDES_HEADERS).join(', ')}.`,
      ].join(' '),
    },
    servers: [{ url: '/' }],
    tags: [
      { name: 'rides-public', description: 'Public serviceability, quote and signed-token tracking' },
      { name: 'rides-customer', description: 'Customer portal rides (customerBearer only)' },
      { name: 'rides-pass', description: 'Customer WheelHouse Pass (customerBearer only)' },
      { name: 'rides-rider', description: 'Rider workspace ride mode (riderBearer only)' },
      { name: 'rides-admin', description: 'Admin/ops console (staff bearer + rides.* permissions)' },
      { name: 'rides-webhook', description: 'Signed gateway webhooks (raw body)' },
    ],
    paths,
    components: {
      securitySchemes: {
        customerBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Customer portal JWT (portal routes only)' },
        riderBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Rider workspace JWT (rider routes only)' },
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'Staff JWT (admin routes + permissions)' },
        webhookSignature: {
          type: 'apiKey',
          in: 'header',
          name: RIDES_HEADERS.webhookSignature,
          description: 'HMAC-SHA256 over `${X-Rides-Timestamp}.${rawBody}`; Razorpay live webhooks use X-Razorpay-Signature over raw body.',
        },
      },
      schemas,
    },
  };
}

export { RIDE_ROUTE_COUNT } from './ride-route-manifest';
