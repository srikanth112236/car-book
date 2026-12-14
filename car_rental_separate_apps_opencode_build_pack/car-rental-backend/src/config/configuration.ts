import { registerAs } from '@nestjs/config';

export default registerAs('app', () => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const jwtAccessSecret = process.env.JWT_ACCESS_SECRET ?? 'change-me-access';
  const jwtRefreshSecret = process.env.JWT_REFRESH_SECRET ?? 'change-me-refresh';

  if (nodeEnv === 'production') {
    if (!process.env.JWT_ACCESS_SECRET || jwtAccessSecret.includes('change-me')) {
      throw new Error('FATAL SECURITY ERROR: Insecure JWT_ACCESS_SECRET in production mode.');
    }
    if (!process.env.JWT_REFRESH_SECRET || jwtRefreshSecret.includes('change-me')) {
      throw new Error('FATAL SECURITY ERROR: Insecure JWT_REFRESH_SECRET in production mode.');
    }
    if (!process.env.FIELD_ENCRYPTION_KEY || process.env.FIELD_ENCRYPTION_KEY.includes('change-me')) {
      throw new Error('FATAL SECURITY ERROR: FIELD_ENCRYPTION_KEY is required in production.');
    }
  }

  return {
    nodeEnv,
    port: parseInt(process.env.PORT ?? '4000', 10),
    webUrl: process.env.WEB_URL ?? 'http://localhost:5173',
    mongodbUri:
      process.env.MONGODB_URI ?? 'mongodb://localhost:27017/car-rental',
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    jwtAccessSecret,
    jwtRefreshSecret,
    jwtAccessExpires: process.env.JWT_ACCESS_EXPIRES ?? '15m',
    jwtRefreshExpires: process.env.JWT_REFRESH_EXPIRES ?? '30d',
    publicLeadApiKey: process.env.PUBLIC_LEAD_API_KEY ?? '',
    metaWebhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? '',
    uploadDir: process.env.UPLOAD_DIR ?? './uploads',
    maxUploadMb: parseInt(process.env.MAX_UPLOAD_MB ?? '10', 10),
    seedCompanyId: process.env.SEED_COMPANY_ID ?? 'company_default',
  };
});
