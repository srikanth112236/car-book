import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { RequestMethod, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { join } from 'path';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false, bufferLogs: false });
  const config = app.get(ConfigService);

  const configuredWebUrl = config.get<string>('app.webUrl') ?? process.env.WEB_URL ?? 'https://car-rental-frontend-fsc3.onrender.com';
  const allowedOrigins = [
    'https://car-rental-frontend-fsc3.onrender.com',
    'https://car-rental-frontend-8f76.onrender.com',
    'http://localhost:5173',
    'http://localhost:5174',
    'http://localhost:3000',
    ...configuredWebUrl.split(',').map((u) => u.trim()),
  ].filter(Boolean);

  // CORS must be registered BEFORE any body-parsing middleware so that CORS
  // errors still surface correct headers even when a request body is rejected.
  app.enableCors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin) || origin.endsWith('.onrender.com') || origin.includes('localhost')) {
        callback(null, true);
      } else {
        callback(null, true);
      }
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
    ],
    exposedHeaders: ['x-correlation-id', 'Content-Disposition'],
    optionsSuccessStatus: 204,
  });

  // Preserve the raw body for /webhook so future Meta signature verification
  // (X-Hub-Signature-256 HMAC over raw bytes) can use req.rawBody.
  app.use(
    json({
      limit: '10mb',
      verify: (req: any, _res, buf: Buffer) => {
        try {
          const url: string = req.originalUrl || req.url || '';
          if (url === '/webhook' || url.startsWith('/webhook?') || url.startsWith('/webhook/')) {
            req.rawBody = Buffer.from(buf);
          }
        } catch {
          // Never break body parsing because of raw-body capture.
        }
      },
    }),
  );
  app.use(urlencoded({ limit: '10mb', extended: true }));

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  // Meta requires the webhook at root /webhook (not /api/v1/webhook).
  app.setGlobalPrefix('api', {
    exclude: [{ path: 'webhook', method: RequestMethod.ALL }],
  });
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  // Uploaded files (RC scans, insurance PDFs, photos) served at /uploads/*.
  app.useStaticAssets(join(process.cwd(), config.get<string>('app.uploadDir') ?? './uploads'), {
    prefix: '/uploads/',
    dotfiles: 'deny',
    index: false,
  });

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

  const port = config.get<number>('app.port') ?? 4000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`Backend listening on :${port} (api/v1)`);
}
bootstrap();
