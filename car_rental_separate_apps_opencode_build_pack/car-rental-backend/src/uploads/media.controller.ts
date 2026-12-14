import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common';
import { Request, Response } from 'express';
import { Readable } from 'stream';
import { Public } from '../common/decorators/auth.decorators';
import { AuditLogService } from '../common/audit/audit-log.service';
import { StorageProvider } from './storage.provider';

@Controller('media')
export class MediaController {
  constructor(
    private readonly storage: StorageProvider,
    private readonly auditLog: AuditLogService,
  ) {}

  private sendObject(res: Response, object: { stream: Readable; contentType?: string; contentLength?: number } | null) {
    if (!object) return res.status(404).end();
    if (object.contentType) res.setHeader('Content-Type', object.contentType);
    if (object.contentLength !== undefined) res.setHeader('Content-Length', String(object.contentLength));
    object.stream.on('error', () => {
      if (!res.headersSent) res.status(404).end();
      else res.destroy();
    });
    return object.stream.pipe(res);
  }

  @Public()
  @Get('public/:year/:month/:file')
  async servePublic(
    @Param('year') year: string,
    @Param('month') month: string,
    @Param('file') file: string,
    @Res() res: Response,
  ) {
    if (!/^\d{4}$/.test(year) || !/^\d{2}$/.test(month)) return res.status(404).end();
    if (!/^[A-Za-z0-9._-]+$/.test(file) || file.includes('..')) return res.status(404).end();
    const object = await this.storage.getFile(`public/${year}/${month}/${file}`);
    if (!object) return res.status(404).end();
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return this.sendObject(res, object);
  }

  @Public()
  @Get('private/:category/:year/:month/:file')
  async servePrivate(
    @Param('category') category: string,
    @Param('year') year: string,
    @Param('month') month: string,
    @Param('file') file: string,
    @Query('exp') exp: string,
    @Query('token') token: string,
    @Query('cid') companyId: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const allowedCategories = new Set(['kyc', 'handover', 'signature', 'vehicle', 'general', 'contract', 'export']);
    if (!allowedCategories.has(category) || !/^\d{4}$/.test(year) || !/^\d{2}$/.test(month)) {
      return res.status(404).end();
    }
    if (!/^[A-Za-z0-9._-]+$/.test(file) || file.includes('..')) {
      return res.status(404).end();
    }
    const fileRef = `private/${category}/${year}/${month}/${file}`;
    if (!token || !this.storage.verifyPrivateToken(fileRef, exp, token, companyId)) {
      return res.status(401).json({ message: 'Invalid or expired media link' });
    }
    const object = await this.storage.getFile(fileRef);
    if (!object) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    void this.auditLog.write({
      companyId: 'private-media',
      actorId: 'signed-url',
      action: 'media.private.download',
      entity: 'media',
      entityId: fileRef,
      after: {
        category,
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        expiresAt: new Date(Number(exp) * 1000).toISOString(),
        storage: this.storage.getProviderName(),
      },
    });
    return this.sendObject(res, object);
  }
}
