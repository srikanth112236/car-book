import 'reflect-metadata';
import { getMetadataStorage } from 'class-validator';

type ValidationMetadata = {
  propertyName?: string;
  type?: string;
  name?: string;
  constraints?: unknown[];
  each?: boolean;
};
import {
  DELIVERY_API_VERSION,
  DELIVERY_CONTRACT_VERSION,
  DELIVERY_HEADERS,
  DELIVERY_IDEMPOTENCY_KEY_PATTERN,
  DELIVERY_IDEMPOTENCY_TTL_HOURS,
} from './contract-headers';
import { DELIVERY_ROUTES, DeliveryRouteContract } from './delivery-route-manifest';
import { DELIVERY_ARRAY_ITEM_OVERRIDES, DELIVERY_DTO_REGISTRY, DeliveryDtoClass } from './dto-registry';

type JsonSchema = Record<string, unknown>;

const REF = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` });

function isClassFunction(value: unknown): value is DeliveryDtoClass {
  return typeof value === 'function' && /^[A-Z]/.test((value as { name?: string }).name || '');
}

function nestedDtoName(designType: unknown): string | undefined {
  if (!isClassFunction(designType)) return undefined;
  return DELIVERY_DTO_REGISTRY[designType.name] ? designType.name : undefined;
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
    Boolean(DELIVERY_ARRAY_ITEM_OVERRIDES[`${dtoName}.${propName}`]);

  const pickScalar = (each: boolean): JsonSchema => {
    const item: JsonSchema = {};
    if (enumValues) {
      item.enum = enumValues;
      const nonStrings = enumValues.some((v: unknown) => typeof v !== 'string');
      item.type = nonStrings ? 'number' : 'string';
    } else if (names.has('isNumber') || names.has('isInt') || names.has('isLatitude') || names.has('isLongitude')) {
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

  const hasNestedMeta = metas.some((m) => m.type === 'nestedValidation' || m.type === 'nestedValidation');
  const hasNestedArrayMeta = metas.some((m) => (m.type === 'nestedValidation' || m.type === 'nestedValidation') && m.each);
  if (hasNestedMeta && !hasNestedArrayMeta) {
    const nested = nestedDtoName(designType);
    if (nested && !isArrayProp) {
      return { schema: REF(nested), optional };
    }
  }

  if (isArrayProp) {
    const override = DELIVERY_ARRAY_ITEM_OVERRIDES[`${dtoName}.${propName}`];
    if (override && override !== 'string' && override !== 'object' && DELIVERY_DTO_REGISTRY[override]) {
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

export function generateDeliveryDtoSchemas(): Record<string, JsonSchema> {
  const storage = getMetadataStorage();
  const schemas: Record<string, JsonSchema> = {};
  for (const [dtoName, dtoClass] of Object.entries(DELIVERY_DTO_REGISTRY)) {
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

function queryParameters(queryDto: string | undefined): Array<Record<string, unknown>> {
  if (!queryDto) return [];
  const schemas = generateDeliveryDtoSchemas();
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

function standardErrorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: REF('ApiError') } },
  };
}

const RESPONSE_HEADERS = {
  [DELIVERY_HEADERS.apiVersion]: {
    description: 'Contract major version echoed on every response',
    schema: { type: 'string', enum: [DELIVERY_API_VERSION] },
  },
  [DELIVERY_HEADERS.correlationId]: {
    description: 'Correlation id for support/audit tracing',
    schema: { type: 'string' },
  },
};

function buildOperation(route: DeliveryRouteContract): Record<string, unknown> {
  const parameters: Array<Record<string, unknown>> = [];
  const pathParams = [...route.path.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]);
  for (const name of pathParams) {
    parameters.push({ name, in: 'path', required: true, schema: { type: 'string' } });
  }
  parameters.push(...queryParameters(route.queryDto));
  if (route.idempotency === 'required' || route.idempotency === 'optional') {
    parameters.push({
      name: DELIVERY_HEADERS.idempotencyKey,
      in: 'header',
      required: route.idempotency === 'required',
      description: `Idempotency key (required=${route.idempotency === 'required'}, TTL ${DELIVERY_IDEMPOTENCY_TTL_HOURS}h)`,
      schema: { type: 'string', pattern: DELIVERY_IDEMPOTENCY_KEY_PATTERN },
    });
  }

  const responseHeaders = { ...RESPONSE_HEADERS };
  if (route.tag === 'delivery-webhook') {
    parameters.push({
      name: DELIVERY_HEADERS.webhookSignature,
      in: 'header',
      required: true,
      description: 'Dev delivery HMAC-SHA256 signature of `${timestamp}.${rawBody}` (Razorpay live events use X-Razorpay-Signature instead)',
      schema: { type: 'string' },
    });
    parameters.push({
      name: DELIVERY_HEADERS.webhookTimestamp,
      in: 'header',
      required: true,
      description: 'Unix/ISO timestamp; requests outside the replay window are rejected (dev delivery HMAC adapter)',
      schema: { type: 'string' },
    });
    parameters.push({
      name: DELIVERY_HEADERS.webhookEventId,
      in: 'header',
      required: false,
      description: 'Provider event id used for idempotent replay protection',
      schema: { type: 'string' },
    });
    if (route.path === '/webhook/delivery/payment') {
      parameters.push({
        name: DELIVERY_HEADERS.razorpaySignature,
        in: 'header',
        required: false,
        description: 'Razorpay HMAC-SHA256 webhook signature over the raw body (live adapter alternative to X-Delivery-* headers)',
        schema: { type: 'string' },
      });
      parameters.push({
        name: DELIVERY_HEADERS.razorpayEventId,
        in: 'header',
        required: false,
        description: 'Razorpay event id header when available; otherwise a deterministic raw-body hash event id is used for idempotency',
        schema: { type: 'string' },
      });
    }
    if (route.path === '/webhook/delivery/kyc') {
      parameters.push({
        name: DELIVERY_HEADERS.kycSignature,
        in: 'header',
        required: false,
        description: 'KYC provider HMAC-SHA256 signature over `${timestamp}.${rawBody}` (alternative to X-Delivery-Signature)',
        schema: { type: 'string' },
      });
      parameters.push({
        name: DELIVERY_HEADERS.kycEventId,
        in: 'header',
        required: false,
        description: 'KYC provider event id header used for idempotent replay protection',
        schema: { type: 'string' },
      });
    }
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
        headers: responseHeaders,
        content: {
          [route.responseContentType ?? 'application/json']: { schema: responseSchemaRef(route.responseDto) },
        },
      },
      400: standardErrorResponse('Validation error / invalid state'),
      401: standardErrorResponse('Missing or invalid credentials'),
      403: standardErrorResponse('Forbidden / wrong tenant or capability'),
      404: standardErrorResponse('Not found'),
      409: standardErrorResponse('Conflict (already taken / invalid transition / duplicate)'),
      422: standardErrorResponse('Policy rejection (serviceability, fare, quota, subscription)'),
    },
  };

  if (route.auth !== 'public') {
    operation.security = [{ [route.auth]: [] }];
  } else {
    operation.security = [];
  }

  if (route.requestDto) {
    if (!DELIVERY_DTO_REGISTRY[route.requestDto]) {
      throw new Error(`Unknown request DTO ${route.requestDto} on ${route.method} ${route.path}`);
    }
    operation.requestBody = {
      required: true,
      content: { 'application/json': { schema: REF(route.requestDto) } },
    };
  }
  return operation;
}

export function buildDeliveryOpenApiDocument(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of DELIVERY_ROUTES) {
    const method = route.method.toLowerCase();
    paths[route.path] = paths[route.path] || {};
    paths[route.path][method] = buildOperation(route);
  }
  const schemas = generateDeliveryDtoSchemas();
  schemas.ApiError = {
    type: 'object',
    properties: {
      statusCode: { type: 'number' },
      code: { type: 'string' },
      message: { type: 'string' },
      correlationId: { type: 'string' },
      details: { type: 'object', additionalProperties: true },
    },
    required: ['statusCode', 'message'],
  };

  return {
    openapi: '3.0.3',
    info: {
      title: 'Kwiqdo Delivery & Rider API',
      version: DELIVERY_CONTRACT_VERSION,
      description:
        'Contract for local delivery (<=40 km), rider workspace and admin ops. ' +
        'URI major version /api/v1; additive changes stay in v1; breaking changes go to /api/v2. ' +
        'All responses echo X-API-Version and X-Correlation-Id.',
    },
    servers: [{ url: '/' }],
    tags: [
      { name: 'delivery-public', description: 'Customer/guest delivery APIs' },
      { name: 'delivery-rider-auth', description: 'Separate rider auth namespace (/rider/auth/*)' },
      { name: 'delivery-public', description: 'Public delivery serviceability, quote, legacy lookup and tracking' },
      { name: 'delivery-customer', description: 'Customer signup (public) and authenticated customer delivery booking APIs (customerBearer only)' },
      { name: 'delivery-rider', description: 'Rider workspace APIs (riderBearer only)' },
      { name: 'delivery-admin', description: 'Admin/support ops APIs (staff bearer)' },
      { name: 'delivery-seller', description: 'Seller-owned fleet delivery jobs' },
      { name: 'delivery-webhook', description: 'Signed provider webhooks' },
    ],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        riderBearer: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Rider-namespace token only; staff cookies/tokens are never accepted.',
        },
        customerBearer: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
          description: 'Customer portal token only (verified CUSTOMER account); staff and rider tokens are rejected.',
        },
        webhookSignature: {
          type: 'apiKey',
          in: 'header',
          name: DELIVERY_HEADERS.webhookSignature,
          description: 'HMAC signature + timestamp + event id headers (replay protected).',
        },
      },
      schemas,
    },
  };
}

export const DELIVERY_CONTRACT_ROUTE_COUNT = DELIVERY_ROUTES.length;
