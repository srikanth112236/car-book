import { promises as fs } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { StorageProvider } from './storage.provider';

function collect(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

describe('StorageProvider local development fallback', () => {
  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
    MEDIA_SIGNING_SECRET: process.env.MEDIA_SIGNING_SECRET,
  };
  let dir: string;

  beforeEach(async () => {
    dir = join(tmpdir(), `car-rental-media-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    process.env.NODE_ENV = 'development';
    process.env.STORAGE_PROVIDER = 'local';
    process.env.MEDIA_SIGNING_SECRET = 'test-media-secret';
  });

  afterEach(async () => {
    if (saved.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = saved.NODE_ENV;
    if (saved.STORAGE_PROVIDER === undefined) delete process.env.STORAGE_PROVIDER;
    else process.env.STORAGE_PROVIDER = saved.STORAGE_PROVIDER;
    if (saved.MEDIA_SIGNING_SECRET === undefined) delete process.env.MEDIA_SIGNING_SECRET;
    else process.env.MEDIA_SIGNING_SECRET = saved.MEDIA_SIGNING_SECRET;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => null);
  });

  function makeProvider() {
    return new StorageProvider({ get: (key: string) => (key === 'app.uploadDir' ? dir : undefined) } as any);
  }

  it('saves, reads, signs and deletes local public/private media', async () => {
    const svc = makeProvider();
    await svc.onModuleInit();
    expect(svc.getProviderName()).toBe('local');

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pub = await svc.savePublicImage(png, 'test.png', 'image/png');
    const pubObj = await svc.getFile(pub.fileRef);
    expect(pubObj?.contentType).toBe('image/png');
    expect(await collect(pubObj!.stream)).toEqual(png);

    const priv = await svc.savePrivate(png, 'kyc.png', 'image/png', 'kyc', 60, 'company_1');
    const token = new URL(`http://localhost${priv.url}`).searchParams.get('token') || '';
    const exp = new URL(`http://localhost${priv.url}`).searchParams.get('exp') || '';
    expect(svc.verifyPrivateToken(priv.fileRef, exp, token, 'company_1')).toBe(true);
    expect(svc.verifyPrivateToken(priv.fileRef, exp, token, 'company_2')).toBe(false);
    const privObj = await svc.getFile(priv.fileRef);
    expect(await collect(privObj!.stream)).toEqual(png);

    await svc.deleteFile(pub.fileRef);
    await svc.deleteFile(priv.fileRef);
    expect(await svc.getFile(pub.fileRef)).toBeNull();
  });

  it('refuses local disk in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.STORAGE_PROVIDER = 'local';
    const svc = makeProvider();
    await expect(svc.onModuleInit()).rejects.toThrow(/Azure Blob Storage is required/i);
  });
});
