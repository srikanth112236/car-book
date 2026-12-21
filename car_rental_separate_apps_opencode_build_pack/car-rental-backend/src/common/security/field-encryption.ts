import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { Schema } from 'mongoose';

/**
 * AES-256-GCM field encryption for India-specific PII (Aadhaar/PAN/bank).
 *
 * - Values are stored as `enc:v1:<iv>:<tag>:<ciphertext>` (base64url parts).
 * - Legacy plaintext values are read as-is until the backfill script runs.
 * - Reads are idempotent and never expose ciphertext when decryption fails.
 * - Production requires FIELD_ENCRYPTION_KEY; local/dev uses a stable fallback.
 */
const PREFIX = 'enc:v1:';
const SENSITIVE_KEYS = new Set([
  'aadhaarNumber',
  'panNumber',
  'bankAccountNumber',
  'ifscCode',
  'accountNumber',
  'upiId',
  'aadhaar',
  'pan',
]);

let cachedKey: Buffer | null = null;

function encryptionKey(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = String(process.env.FIELD_ENCRYPTION_KEY || '').trim();
  if (raw) {
    const base64 = Buffer.from(raw, 'base64');
    if (base64.length === 32) {
      cachedKey = base64;
      return cachedKey;
    }
    const hex = /^[a-f0-9]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : null;
    if (hex?.length === 32) {
      cachedKey = hex;
      return cachedKey;
    }
    cachedKey = createHash('sha256').update(raw).digest();
    return cachedKey;
  }
  if ((process.env.NODE_ENV || '').toLowerCase() === 'production') {
    throw new Error('FIELD_ENCRYPTION_KEY is required in production');
  }
  cachedKey = createHash('sha256').update('dev-field-encryption-key-v1').digest();
  return cachedKey;
}

export function isEncryptedValue(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function encryptValue(value: unknown): unknown {
  if (typeof value !== 'string' || !value || value.startsWith(PREFIX)) return value;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64url')}:${tag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptValue(value: unknown): unknown {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  try {
    const [ivPart, tagPart, dataPart] = value.slice(PREFIX.length).split(':');
    if (!ivPart || !tagPart || !dataPart) return '';
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivPart, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagPart, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataPart, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // Never return ciphertext to a caller or UI.
    return '';
  }
}

function transformObjectFieldsInPlace(value: any, mode: 'encrypt' | 'decrypt'): any {
  if (Array.isArray(value)) {
    for (const item of value) transformObjectFieldsInPlace(item, mode);
    return value;
  }
  if (!isPlainObject(value)) return value;
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEYS.has(key) && typeof item === 'string') {
      value[key] = mode === 'encrypt' ? encryptValue(item) : decryptValue(item);
    } else if (item && typeof item === 'object') {
      transformObjectFieldsInPlace(item, mode);
    }
  }
  return value;
}

function isPlainObject(value: any): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value) || Buffer.isBuffer(value) || value instanceof Date) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function encryptObjectFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => encryptObjectFields(item)) as T;
  if (!isPlainObject(value)) return value;
  const out: any = { ...(value as any) };
  for (const [key, item] of Object.entries(out)) {
    if (SENSITIVE_KEYS.has(key) && typeof item === 'string') out[key] = encryptValue(item);
    else if (item && typeof item === 'object') out[key] = encryptObjectFields(item);
  }
  return out;
}

export function decryptObjectFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => decryptObjectFields(item)) as T;
  if (!isPlainObject(value)) return value;
  const out: any = { ...(value as any) };
  for (const [key, item] of Object.entries(out)) {
    if (SENSITIVE_KEYS.has(key) && typeof item === 'string') out[key] = decryptValue(item);
    else if (item && typeof item === 'object') out[key] = decryptObjectFields(item);
  }
  return out;
}

function decryptHydratedDoc(doc: any, objectFields: string[]) {
  if (!doc || typeof doc !== 'object') return;
  if (doc._doc) {
    for (const key of Object.keys(doc._doc)) {
      if (SENSITIVE_KEYS.has(key) && typeof doc._doc[key] === 'string') {
        doc._doc[key] = decryptValue(doc._doc[key]);
      } else if (objectFields.includes(key) && doc._doc[key] && typeof doc._doc[key] === 'object') {
        doc._doc[key] = transformObjectFieldsInPlace(doc._doc[key], 'decrypt');
      }
    }
  } else {
    decryptObjectFields(doc);
  }
}

function encryptHydratedDoc(doc: any, objectFields: string[]) {
  if (!doc || typeof doc !== 'object') return;
  if (doc._doc) {
    for (const key of Object.keys(doc._doc)) {
      if (SENSITIVE_KEYS.has(key) && typeof doc._doc[key] === 'string') {
        doc._doc[key] = encryptValue(doc._doc[key]);
      } else if (objectFields.includes(key) && doc._doc[key] && typeof doc._doc[key] === 'object') {
        doc._doc[key] = transformObjectFieldsInPlace(doc._doc[key], 'encrypt');
        if (typeof doc.markModified === 'function') doc.markModified(key);
      }
    }
  }
}

function decryptPlainDoc(doc: any, objectFields: string[]): any {
  if (!doc || typeof doc !== 'object') return doc;
  for (const key of Object.keys(doc)) {
    const value = doc[key];
    if (SENSITIVE_KEYS.has(key) && typeof value === 'string') {
      doc[key] = decryptValue(value);
    } else if (objectFields.includes(key) && value && typeof value === 'object') {
      doc[key] = transformObjectFieldsInPlace(value, 'decrypt');
    }
  }
  return doc;
}

function encryptUpdate(update: any) {
  if (!update || typeof update !== 'object') return;
  for (const operator of ['$set', '$setOnInsert']) {
    if (update[operator] && typeof update[operator] === 'object') {
      update[operator] = encryptObjectFields(update[operator]);
    }
  }
}

/**
 * Attach transparent encryption to a schema. Top-level sensitive paths get a
 * setter, so normal document writes/updates are encrypted. Object fields
 * (savedKyc, kycDocuments) are encrypted recursively on save/update and
 * decrypted on read, including .lean() results.
 */
export function fieldEncryptionPlugin(
  schema: Schema,
  options: { objectFields?: string[] } = {},
) {
  const objectFields = options.objectFields ?? [];

  for (const key of SENSITIVE_KEYS) {
    const path: any = schema.path(key);
    if (path?.set) path.set((value: unknown) => encryptValue(value));
  }

  // Mongoose 9 removed the `next` callback from hooks; sync hooks complete on return.
  schema.pre('save', function () {
    encryptHydratedDoc(this, objectFields);
  });

  schema.post('save', function (doc) {
    decryptHydratedDoc(doc, objectFields);
  });

  schema.post('find', function (docs: any[]) {
    if (!Array.isArray(docs)) return;
    for (const doc of docs) {
      if (doc && typeof doc === 'object' && doc._doc) decryptHydratedDoc(doc, objectFields);
      else decryptPlainDoc(doc, objectFields);
    }
  });

  for (const hook of ['findOne', 'findOneAndUpdate', 'findOneAndReplace'] as const) {
    schema.post(hook, function (doc: any) {
      if (doc && typeof doc === 'object' && doc._doc) decryptHydratedDoc(doc, objectFields);
      else decryptPlainDoc(doc, objectFields);
    });
  }

  for (const hook of ['updateOne', 'updateMany', 'findOneAndUpdate', 'findOneAndReplace', 'replaceOne'] as const) {
    schema.pre(hook, function () {
      encryptUpdate(this.getUpdate?.());
    });
  }
}
