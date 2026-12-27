import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { RequestMethod, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import { accessTokenFromCookie } from './auth/auth-cookies';
import { allowedCorsOrigins, isCorsOriginAllowed } from './common/security/cors-origin';
import { RedisIoAdapter } from './common/realtime/redis-io.adapter';
import { initBackendSentry } from './common/observability/sentry';

async function bootstrap() {
  initBackendSentry();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, bufferLogs: false });
  const config = app.get(ConfigService);

  const isProduction =
    config.get<string>('app.env') === 'production' || process.env.NODE_ENV === 'production';
  const configuredWebUrl =
    config.get<string>('app.webUrl') ?? process.env.WEB_URL ?? (isProduction ? '' : 'http://localhost:5173');
  const allowedOrigins = allowedCorsOrigins({
    webUrl: configuredWebUrl,
    extraOrigins: process.env.CORS_EXTRA_ORIGINS,
    isProduction,
  });

  // CORS must be registered BEFORE any body-parsing middleware so that CORS
  // errors still surface correct headers even when a request body is rejected.
  // Explicit allow-list only: configured WEB_URL + CORS_EXTRA_ORIGINS; the
  // localhost wildcard is enabled in development only. Never reflect arbitrary
  // origins.
  app.enableCors({
    origin: (origin, callback) => {
      callback(null, isCorsOriginAllowed(origin, allowedOrigins, isProduction));
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Accept',
      'Authorization',
      'X-Requested-With',
      'Origin',
      'x-company-id',
      'x-branch-id',
      'x-api-key',
      'x-correlation-id',
      // Sent by the SPA api-client for every request (double-submit CSRF).
      // Missing here makes Chrome reject the preflight with a CORS error.
      'x-csrf-token',
      // Required on delivery booking/action/rider mutations (Chunk 2.7/6.8).
      'idempotency-key',
    ],
    exposedHeaders: ['x-correlation-id', 'Content-Disposition'],
    optionsSuccessStatus: 204,
  });

  // Preserve the exact raw body for every signed webhook. Razorpay/Meta sign
  // the bytes they sent; re-serialising JSON changes whitespace/key order and
  // makes HMAC verification fail in production.
  app.use(
    json({
      limit: '10mb',
      verify: (req: any, _res, buf: Buffer) => {
        try {
          const url: string = req.originalUrl || req.url || '';
          const path = url.split('?')[0];
          const isWebhook =
            path === '/webhook' ||
            path.startsWith('/webhook/') ||
            path === '/api/v1/saas/webhook' ||
            path.startsWith('/api/v1/saas/webhook/') ||
            path === '/api/v1/payments/razorpay/webhook' ||
            path.startsWith('/api/v1/payments/razorpay/webhook/') ||
            path.startsWith('/api/v1/messaging/receipts/');
          if (isWebhook) {
            req.rawBody = Buffer.from(buf);
          }
        } catch {
          // Never break body parsing because of raw-body capture.
        }
      },
    }),
  );
  app.use(urlencoded({ limit: '10mb', extended: true }));

  // Compatibility bridge for public portal controllers that historically read
  // Authorization directly: promote the HttpOnly access cookie into the
  // request header when no Bearer token was supplied.
  app.use((req: any, _res: any, next: () => void) => {
    if (!req.headers?.authorization) {
      const cookieToken = accessTokenFromCookie(req);
      if (cookieToken) req.headers.authorization = `Bearer ${cookieToken}`;
    }
    next();
  });

  // Container Apps/Front Door terminate TLS and forward the client address.
  // Trust exactly one proxy hop; never trust arbitrary X-Forwarded-For.
  if (['1', 'true', 'yes'].includes(String(process.env.TRUST_PROXY || '').toLowerCase())) {
    app.set('trust proxy', 1);
  }
  app.enableShutdownHooks();
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  // Meta requires the webhook at root /webhook (not /api/v1/webhook).
  app.setGlobalPrefix('api', {
    exclude: [
      { path: 'webhook', method: RequestMethod.ALL },
      { path: 'webhook/delivery/payment', method: RequestMethod.POST },
      { path: 'webhook/delivery/kyc', method: RequestMethod.POST },
      { path: 'webhook/rides/payment', method: RequestMethod.POST },
      { path: 'webhook/rides/settlement', method: RequestMethod.POST },
    ],
  });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  // No public static upload mount. Every stored file is served through the
  // signed /api/v1/media/private/... controller with expiry and path checks.
  app.use('/uploads', (_req: any, res: any) => res.status(404).end());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  const swagger = new DocumentBuilder()
    .setTitle('Car Rental Backend')
    .setDescription('Car Rental Management System API (Phases 1-5)')
    .setVersion('1.0')
    .addBearerAuth()
    .addApiKey({ type: 'apiKey', name: 'x-api-key', in: 'header' }, 'api-key')
    .build();
  // Phase 5 harden: Swagger docs only in non-production.
  const nodeEnv = config.get<string>('app.nodeEnv') ?? process.env.NODE_ENV ?? 'development';
  if (nodeEnv !== 'production') {
    const doc = SwaggerModule.createDocument(app, swagger);
    SwaggerModule.setup('api/docs', app, doc);
  }

  const redisIoAdapter = new RedisIoAdapter(app);
  await redisIoAdapter.connectToRedis(config.get<string>('app.redisUrl') ?? process.env.REDIS_URL);
  app.useWebSocketAdapter(redisIoAdapter);

  const port = config.get<number>('app.port') ?? 4000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`Backend listening on :${port} (api/v1)`);
}
bootstrap();
